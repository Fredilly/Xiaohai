import Fastify from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { registerFoodStockRoutes } from '../src/inventory/food-stock-routes.js';
import { FoodStockError } from '../src/inventory/food-stock-operations-service.js';
import type { StaffAuthorizationService } from '../src/auth/staff-authorization.js';
import type { FoodStockOperationsService } from '../src/inventory/food-stock-operations-service.js';
import type { FoodBatchMovementService } from '../src/inventory/food-batch-movement-service.js';
import type { FoodLogisticsService } from '../src/inventory/food-logistics-service.js';
const input = {
  storeId: randomUUID(),
  skuId: randomUUID(),
  kind: 'PACKAGED_FOOD',
  expectedInventoryVersion: 0,
  lotCode: 'TEST',
  manufacturedOn: null,
  expiresOn: '2099-12-31',
  quantity: 1,
  idempotencyKey: randomUUID(),
  reason: 'Synthetic',
  sourceRef: 'synthetic:test',
};
function fixture(enabled?: boolean) {
  const app = Fastify();
  const receive = vi.fn().mockResolvedValue({ replayed: false });
  const read = vi.fn().mockResolvedValue({ checkoutEnabled: false });
  const movement = vi.fn().mockResolvedValue({ replayed: false });
  const receiveReturn = vi.fn().mockResolvedValue({ replayed: false });
  const orderAllocations = vi.fn().mockResolvedValue({
    orderId: input.skuId,
    storeId: input.storeId,
    status: 'COMPLETED',
    allocations: [],
  });
  const trace = vi.fn().mockResolvedValue({
    batchId: input.skuId,
    storeId: input.storeId,
    lotCode: 'SYNTHETIC',
    transfers: [],
    returns: [],
  });
  const permission = vi.fn();
  registerFoodStockRoutes(app, {
    writesEnabled: enabled,
    staffAuthorization: {
      authenticate: vi.fn().mockResolvedValue({ staffAccountId: randomUUID() }),
      requirePermission: permission,
    } as unknown as StaffAuthorizationService,
    food: { receive, read } as unknown as FoodStockOperationsService,
    movement: { apply: movement } as unknown as FoodBatchMovementService,
    logistics: { receiveReturn, orderAllocations, trace } as unknown as FoodLogisticsService,
  });
  return { app, receive, read, movement, receiveReturn, orderAllocations, trace, permission };
}
describe('food stock HTTP fail-closed boundary', () => {
  it.each([undefined, false])('default/off writes cannot reach service (%s)', async (enabled) => {
    const f = fixture(enabled);
    try {
      const r = await f.app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/food-stock/intake',
        payload: input,
      });
      expect(r.statusCode).toBe(503);
      expect(r.json<{ error: { code: string } }>().error.code).toBe('FOOD_STOCK_WRITES_DISABLED');
      expect(f.receive).not.toHaveBeenCalled();
    } finally {
      await f.app.close();
    }
  });
  it('enabled writes still require both permissions', async () => {
    const f = fixture(true);
    try {
      const r = await f.app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/food-stock/intake',
        payload: input,
      });
      expect(r.statusCode).toBe(201);
      expect(f.permission.mock.calls.map((c) => c[1] as unknown)).toEqual([
        'inventory.read',
        'inventory.receive',
      ]);
      expect(f.receive).toHaveBeenCalledOnce();
    } finally {
      await f.app.close();
    }
  });
  it.each([
    new Error('postgresql://secret:password@private/db?signature=secret'),
    new FoodStockError('FORBIDDEN'),
  ])('never serializes raw service errors', async (error) => {
    const f = fixture(true);
    try {
      f.receive.mockRejectedValue(error);
      const r = await f.app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/food-stock/intake',
        payload: input,
      });
      expect([403, 500]).toContain(r.statusCode);
      expect(r.body).not.toMatch(/postgresql|password|signature|private/);
    } finally {
      await f.app.close();
    }
  });
  it('rejects URL evidence and extra fields before calling service', async () => {
    const f = fixture(true);
    try {
      for (const payload of [
        { ...input, sourceRef: 'https://private/?sig=secret' },
        { ...input, unsafe: true },
      ]) {
        const r = await f.app.inject({
          method: 'POST',
          url: '/api/v1/staff/inventory/food-stock/intake',
          payload,
        });
        expect(r.statusCode).toBe(400);
        expect(r.body).not.toContain('secret');
      }
      expect(f.receive).not.toHaveBeenCalled();
    } finally {
      await f.app.close();
    }
  });
  it('physical return requires the explicit write gate before any logistics service', async () => {
    const f = fixture(false);
    try {
      const result = await f.app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/food-stock/physical-returns',
        payload: {
          reservationId: randomUUID(),
          quantity: 1,
          idempotencyKey: randomUUID(),
          reason: 'Synthetic physical receipt',
          sourceRef: 'synthetic:receipt:1',
        },
      });
      expect(result.statusCode).toBe(503);
      expect(result.json<{ error: { code: string } }>().error.code).toBe(
        'FOOD_STOCK_WRITES_DISABLED',
      );
      expect(f.receiveReturn).not.toHaveBeenCalled();
    } finally {
      await f.app.close();
    }
  });

  it.each(['disposition', 'movements'] as const)(
    'does not reach the %s write handler while the stock gate is off',
    async (operation) => {
      const f = fixture(false);
      const payload =
        operation === 'disposition'
          ? {
              storeId: input.storeId,
              skuId: input.skuId,
              batchId: randomUUID(),
              expectedInventoryVersion: 0,
              expectedVersion: 0,
              state: 'HELD',
              idempotencyKey: randomUUID(),
              reason: 'Synthetic quarantine',
              sourceRef: 'synthetic:test',
            }
          : {
              storeId: input.storeId,
              skuId: input.skuId,
              expectedInventoryVersion: 0,
              kind: 'DAMAGE',
              idempotencyKey: randomUUID(),
              reason: 'Synthetic loss',
              lines: [{ batchId: randomUUID(), expectedVersion: 0, quantity: 1 }],
            };
      try {
        const result = await f.app.inject({
          method: 'POST',
          url: `/api/v1/staff/inventory/food-stock/${operation}`,
          payload,
        });
        expect(result.statusCode).toBe(503);
        expect(result.json<{ error: { code: string } }>().error.code).toBe(
          'FOOD_STOCK_WRITES_DISABLED',
        );
        expect(f.receive).not.toHaveBeenCalled();
        expect(f.movement).not.toHaveBeenCalled();
      } finally {
        await f.app.close();
      }
    },
  );

  it('keeps scoped read-only batch evidence available when writes are disabled', async () => {
    const f = fixture(false);
    try {
      const order = await f.app.inject({
        method: 'GET',
        url: `/api/v1/staff/inventory/food-stock/order/${input.skuId}`,
      });
      const trace = await f.app.inject({
        method: 'GET',
        url: `/api/v1/staff/inventory/food-stock/trace/${input.skuId}`,
      });
      expect(order.statusCode).toBe(200);
      expect(trace.statusCode).toBe(200);
      expect(f.orderAllocations).toHaveBeenCalledOnce();
      expect(f.trace).toHaveBeenCalledOnce();
      expect(f.receiveReturn).not.toHaveBeenCalled();
      expect(f.permission.mock.calls.every((call) => call[1] === 'inventory.read')).toBe(true);
    } finally {
      await f.app.close();
    }
  });
  it('rejects signed URL return evidence without echoing it', async () => {
    const f = fixture(true);
    try {
      const result = await f.app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/food-stock/physical-returns',
        payload: {
          reservationId: randomUUID(),
          quantity: 1,
          idempotencyKey: randomUUID(),
          reason: 'Synthetic',
          sourceRef: 'https://private.test/?signature=secret',
        },
      });
      expect(result.statusCode).toBe(400);
      expect(result.body).not.toContain('secret');
    } finally {
      await f.app.close();
    }
  });
});
