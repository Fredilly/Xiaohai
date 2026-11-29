import type { FastifyInstance } from 'fastify';

// The launch edition exposes catalog and inventory reads, but cannot accept
// consumer orders, payments or rental reservations until those workflows are
// separately approved. The guard is server-side so old Mini Program builds and
// direct API callers cannot bypass the hidden release UI.
const frozenConsumerWrites = new Set([
  'POST /api/v1/commerce/cart/items',
  'PUT /api/v1/commerce/cart/items/:id',
  'POST /api/v1/commerce/orders',
  'POST /api/v1/fulfillment/orders',
  'POST /api/v1/rentals',
  'POST /api/v1/payments/wechat',
]);

export function registerPublicTransactionFreeze(app: FastifyInstance, environment: string) {
  if (environment !== 'production') return;
  app.addHook('onRequest', (request, reply, done) => {
    const route = request.routeOptions.url;
    if (!route || !frozenConsumerWrites.has(`${request.method} ${route}`)) {
      done();
      return;
    }
    request.log.warn(
      { requestId: request.id, route, event: 'PUBLIC_TRANSACTION_FROZEN' },
      'Consumer transaction rejected in launch edition',
    );
    void reply
      .status(503)
      .header('Cache-Control', 'no-store')
      .send({
        error: {
          code: 'FEATURE_DISABLED',
          message: 'Online transactions are not available yet',
          requestId: request.id,
        },
      });
  });
}
