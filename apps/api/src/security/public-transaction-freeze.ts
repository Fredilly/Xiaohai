import type { FastifyInstance } from 'fastify';

// The launch edition exposes catalog, inventory and saved AI-work reads, but
// cannot accept transactions or new AI writes until those workflows are
// separately approved. The server guard protects old Mini Program builds and
// direct API callers that bypass the frozen release UI.
const frozenConsumerWrites = new Set([
  'POST /api/v1/commerce/cart/items',
  'PUT /api/v1/commerce/cart/items/:id',
  'DELETE /api/v1/commerce/cart/items/:id',
  'POST /api/v1/commerce/orders',
  'POST /api/v1/commerce/orders/:id/cancel',
  'POST /api/v1/fulfillment/orders',
  'POST /api/v1/rentals',
  'POST /api/v1/rentals/:id/cancel',
  'POST /api/v1/payments/wechat',
  'POST /api/v1/staff/refunds',
  'POST /api/v1/staff/stores/:storeId/refunds',
  'POST /api/v1/staff/payments/:id/reconcile',
  'POST /api/v1/staff/stores/:storeId/payments/:id/reconcile',
  'POST /api/v1/staff/rentals/:id/borrow',
  'POST /api/v1/staff/rentals/:id/return',
  'POST /api/v1/staff/rentals/:id/cancel',
  'POST /api/v1/staff/fulfillment/orders/:id/pickup/ready',
  'POST /api/v1/staff/fulfillment/orders/:id/pickup/verify',
  'POST /api/v1/staff/fulfillment/orders/:id/delivery/dispatch',
  'POST /api/v1/staff/fulfillment/orders/:id/delivery/complete',
  'POST /api/v1/commissions/withdrawals',
  'POST /api/v1/commissions/withdrawals/:id/cancel',
  'POST /api/v1/staff/commissions/rules',
  'POST /api/v1/staff/commissions/rules/:id/status',
  'POST /api/v1/staff/commissions/events/:id/settle',
  'POST /api/v1/staff/commissions/withdrawals/:id/review',
  'POST /api/v1/staff/finance/reconciliation-runs',
  'POST /api/v1/staff/delivery-zones',
  'POST /api/v1/staff/ai/jobs',
  'POST /api/v1/staff/ai/jobs/:id/retry',
]);

export function registerPublicLaunchWriteFreeze(app: FastifyInstance, environment: string) {
  if (environment !== 'production') return;
  app.addHook('onRequest', (request, reply, done) => {
    const route = request.routeOptions.url;
    const isMutation = !['GET', 'HEAD', 'OPTIONS'].includes(request.method);
    const isDeferredAiWrite = isMutation && route?.startsWith('/api/v1/ai/');
    // Future cancellation/review routes must not silently bypass the freeze.
    const isDeferredCommissionWrite =
      isMutation &&
      (route?.startsWith('/api/v1/commissions/withdrawals') ||
        route?.startsWith('/api/v1/staff/commissions/'));
    // Food batch changes are retained for isolated UAT but cannot be enabled
    // on the public launch merely by flipping FOOD_STOCK_WRITES_ENABLED.
    const isDeferredFoodStockWrite =
      isMutation && route?.startsWith('/api/v1/staff/inventory/food-stock/');
    if (
      !route ||
      (!isDeferredAiWrite &&
        !isDeferredCommissionWrite &&
        !isDeferredFoodStockWrite &&
        !frozenConsumerWrites.has(`${request.method} ${route}`))
    ) {
      done();
      return;
    }
    request.log.warn(
      { requestId: request.id, route, event: 'PUBLIC_LAUNCH_WRITE_FROZEN' },
      'Deferred launch write rejected',
    );
    void reply
      .status(503)
      .header('Cache-Control', 'no-store')
      .send({
        error: {
          code: 'FEATURE_DISABLED',
          message: 'This feature is not available in the launch edition',
          requestId: request.id,
        },
      });
  });
}
