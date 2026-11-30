import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerFulfillmentRoutes } from '../fulfillment/fulfillment-routes.js';
import { registerPublicLaunchWriteFreeze } from './public-transaction-freeze.js';

const id = '11111111-1111-4111-8111-111111111111';
const key = '22222222-2222-4222-8222-222222222222';

const deferredActions = [
  `/api/v1/staff/fulfillment/orders/${id}/pickup/ready`,
  `/api/v1/staff/fulfillment/orders/${id}/pickup/verify`,
  `/api/v1/staff/fulfillment/orders/${id}/delivery/dispatch`,
  `/api/v1/staff/fulfillment/orders/${id}/delivery/complete`,
] as const;

function fixture(environment: string) {
  const app = Fastify({ logger: false });
  const view = {
    orderId: id,
    method: 'PICKUP',
    store: { id, name: 'Isolated test store' },
    deliveryFeeMinor: 0,
    pickup: null,
    delivery: null,
  };
  const writes = {
    markPickupReady: vi.fn().mockResolvedValue(view),
    verifyPickup: vi.fn().mockResolvedValue(view),
    dispatchDelivery: vi.fn().mockResolvedValue(view),
    completeDelivery: vi.fn().mockResolvedValue(view),
  };
  const staffAuthorization = {
    authenticate: vi.fn().mockResolvedValue({ staffAccountId: id }),
    requirePermission: vi.fn(),
  };
  const fulfillment = {
    ...writes,
    listForStaff: vi.fn().mockResolvedValue({ items: [] }),
    listZones: vi.fn().mockResolvedValue({ items: [] }),
    getForConsumer: vi.fn().mockResolvedValue(view),
    quote: vi.fn().mockResolvedValue({
      method: 'PICKUP',
      store: { id, name: 'Isolated test store' },
      subtotalMinor: 100,
      deliveryFeeMinor: 0,
      totalMinor: 100,
      deliveryZone: null,
    }),
  };
  registerPublicLaunchWriteFreeze(app, environment);
  registerFulfillmentRoutes(app, {
    fulfillment: fulfillment as unknown as Parameters<
      typeof registerFulfillmentRoutes
    >[1]['fulfillment'],
    consumerSessions: {
      verify: vi.fn().mockReturnValue({ consumerUserId: id }),
    } as unknown as Parameters<typeof registerFulfillmentRoutes>[1]['consumerSessions'],
    staffAuthorization: staffAuthorization as unknown as Parameters<
      typeof registerFulfillmentRoutes
    >[1]['staffAuthorization'],
  });
  return { app, writes, staffAuthorization, fulfillment };
}

describe('production V1 deferred fulfillment actions on registered routes', () => {
  it.each(deferredActions)('blocks POST %s before authentication or domain writes', async (url) => {
    const { app, writes, staffAuthorization } = fixture('production');
    try {
      const response = await app.inject({ method: 'POST', url, payload: {} });
      expect(response.statusCode).toBe(503);
      expect(response.json()).toMatchObject({ error: { code: 'FEATURE_DISABLED' } });
      expect(response.headers['cache-control']).toBe('no-store');
      for (const mutation of Object.values(writes)) expect(mutation).not.toHaveBeenCalled();
      expect(staffAuthorization.authenticate).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('keeps authenticated fulfillment and delivery-zone reads and read-only quote available', async () => {
    const { app, writes, fulfillment } = fixture('production');
    try {
      for (const url of [
        '/api/v1/staff/fulfillment',
        '/api/v1/staff/delivery-zones',
        `/api/v1/fulfillment/orders/${id}`,
      ]) {
        const response = await app.inject({
          method: 'GET',
          url,
          headers: { authorization: 'Bearer test' },
        });
        expect(response.statusCode, url).toBe(200);
      }
      const quote = await app.inject({
        method: 'POST',
        url: '/api/v1/fulfillment/quote',
        headers: { authorization: 'Bearer test' },
        payload: { method: 'PICKUP', storeId: id },
      });
      expect(quote.statusCode).toBe(200);
      expect(fulfillment.quote).toHaveBeenCalledOnce();
      for (const mutation of Object.values(writes)) expect(mutation).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('retains isolated staging fulfillment UAT writes', async () => {
    const { app, writes } = fixture('staging');
    try {
      const response = await app.inject({
        method: 'POST',
        url: deferredActions[0],
        payload: { idempotencyKey: key },
      });
      expect(response.statusCode).toBe(200);
      expect(writes.markPickupReady).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
