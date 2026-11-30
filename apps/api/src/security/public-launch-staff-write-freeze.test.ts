import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerCommissionRoutes } from '../commission/commission-routes.js';
import { registerPaymentRoutes } from '../payments/payment-routes.js';
import { registerRentalRoutes } from '../rental/rental-routes.js';
import { registerPublicLaunchWriteFreeze } from './public-transaction-freeze.js';

const id = '11111111-1111-4111-8111-111111111111';
const key = '22222222-2222-4222-8222-222222222222';

// Every endpoint below is registered by the real domain route modules, not a
// stand-in route that might drift away from production's exact Fastify URL.
// The stacked #253 candidate does not yet register the store-scoped refund
// and payment routes included in #250's broader integration base. Keep their
// freeze patterns unchanged; assert only routes this candidate actually has.
const deferredWrites = [
  `/api/v1/staff/refunds`,
  `/api/v1/staff/payments/${id}/reconcile`,
  `/api/v1/staff/rentals/${id}/borrow`,
  `/api/v1/staff/rentals/${id}/return`,
  '/api/v1/commissions/withdrawals',
  `/api/v1/commissions/withdrawals/${id}/cancel`,
  '/api/v1/staff/commissions/rules',
  `/api/v1/staff/commissions/rules/${id}/status`,
  `/api/v1/staff/commissions/events/${id}/settle`,
  `/api/v1/staff/commissions/withdrawals/${id}/review`,
] as const;

function fixture(environment: string) {
  const app = Fastify({ logger: false });
  const spies = {
    requestRefund: vi.fn(),
    requestStoreRefund: vi.fn(),
    reconcile: vi.fn(),
    reconcileStorePayment: vi.fn(),
    borrow: vi.fn(),
    returnRental: vi.fn().mockResolvedValue({ returned: true }),
    cancelStaff: vi.fn().mockResolvedValue({ cancelled: true }),
    createWithdrawal: vi.fn(),
    createRule: vi.fn(),
    setRuleStatus: vi.fn(),
    settle: vi.fn(),
    reviewWithdrawal: vi.fn(),
    cancelWithdrawal: vi.fn().mockResolvedValue({
      id,
      amountMinor: 100,
      status: 'CANCELLED',
      clientRequestId: 'synthetic',
      version: 2,
      createdAt: '2026-11-20T00:00:00.000Z',
      paidAt: null,
    }),
  };
  const staffAuthorization = {
    authenticate: vi.fn().mockResolvedValue({ staffAccountId: id }),
    requirePermission: vi.fn(),
    requireDataScope: vi.fn(),
  };
  const consumerSessions = { verify: vi.fn().mockReturnValue({ consumerUserId: id }) };
  registerPublicLaunchWriteFreeze(app, environment);
  registerPaymentRoutes(app, {
    payments: {
      ...spies,
      list: vi.fn().mockResolvedValue([]),
      listStorePayments: vi.fn().mockResolvedValue([]),
    } as unknown as Parameters<typeof registerPaymentRoutes>[1]['payments'],
    consumerSessions: consumerSessions as unknown as Parameters<
      typeof registerPaymentRoutes
    >[1]['consumerSessions'],
    staffAuthorization: staffAuthorization as unknown as Parameters<
      typeof registerPaymentRoutes
    >[1]['staffAuthorization'],
  });
  registerRentalRoutes(app, {
    rental: {
      ...spies,
      listForStaff: vi.fn().mockResolvedValue({ items: [] }),
    } as unknown as Parameters<typeof registerRentalRoutes>[1]['rental'],
    consumerSessions: consumerSessions as unknown as Parameters<
      typeof registerRentalRoutes
    >[1]['consumerSessions'],
    staffAuthorization: staffAuthorization as unknown as Parameters<
      typeof registerRentalRoutes
    >[1]['staffAuthorization'],
  });
  registerCommissionRoutes(app, {
    commission: {
      ...spies,
      listWithdrawals: vi.fn().mockResolvedValue({ withdrawals: [] }),
      staffOverview: vi.fn().mockResolvedValue({ rules: [], earnings: [], withdrawals: [] }),
    } as unknown as Parameters<typeof registerCommissionRoutes>[1]['commission'],
    consumerSessions: consumerSessions as unknown as Parameters<
      typeof registerCommissionRoutes
    >[1]['consumerSessions'],
    staffAuthorization: staffAuthorization as unknown as Parameters<
      typeof registerCommissionRoutes
    >[1]['staffAuthorization'],
  });
  return { app, spies, staffAuthorization };
}

describe('production V1 finance/rental write boundary on registered routes', () => {
  it.each(deferredWrites)(
    'rejects POST %s before authorization or domain mutations',
    async (url) => {
      const { app, spies, staffAuthorization } = fixture('production');
      try {
        const response = await app.inject({ method: 'POST', url, payload: {} });
        expect(response.statusCode).toBe(503);
        expect(response.json()).toMatchObject({ error: { code: 'FEATURE_DISABLED' } });
        expect(response.headers['cache-control']).toBe('no-store');
        for (const spy of Object.values(spies)) expect(spy).not.toHaveBeenCalled();
        expect(staffAuthorization.authenticate).not.toHaveBeenCalled();
      } finally {
        await app.close();
      }
    },
  );

  it('preserves permitted reads and rental cancellation as an explicit safety exception', async () => {
    const { app, spies } = fixture('production');
    try {
      const reads = [
        '/api/v1/staff/payments',
        '/api/v1/staff/rentals',
        '/api/v1/staff/commissions',
        '/api/v1/commissions/withdrawals',
      ];
      for (const url of reads) {
        const response = await app.inject({
          method: 'GET',
          url,
          headers: { authorization: 'Bearer test' },
        });
        expect(response.statusCode, url).toBe(200);
      }
      const rentalCancellation = await app.inject({
        method: 'POST',
        url: `/api/v1/staff/rentals/${id}/cancel`,
        payload: { idempotencyKey: key },
      });
      expect(rentalCancellation.statusCode).toBe(200);
      expect(spies.cancelStaff).toHaveBeenCalledOnce();
      const withdrawalCancellation = await app.inject({
        method: 'POST',
        url: `/api/v1/commissions/withdrawals/${id}/cancel`,
        headers: { authorization: 'Bearer test' },
      });
      expect(withdrawalCancellation.statusCode).toBe(503);
      expect(withdrawalCancellation.json()).toMatchObject({ error: { code: 'FEATURE_DISABLED' } });
      expect(spies.cancelWithdrawal).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('does not alter isolated Staging staff rental actions', async () => {
    const { app, spies } = fixture('staging');
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/staff/rentals/${id}/return`,
        payload: { idempotencyKey: key },
      });
      expect(response.statusCode).toBe(200);
      expect(spies.returnRental).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });

  it('retains isolated Staging withdrawal cancellation for existing UAT records', async () => {
    const { app, spies } = fixture('staging');
    try {
      const response = await app.inject({
        method: 'POST',
        url: `/api/v1/commissions/withdrawals/${id}/cancel`,
        headers: { authorization: 'Bearer test' },
      });
      expect(response.statusCode).toBe(200);
      expect(spies.cancelWithdrawal).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
