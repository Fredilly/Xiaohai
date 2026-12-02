import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerPublicLaunchWriteFreeze } from './public-transaction-freeze.js';

const consumerWrites = [
  ['POST', '/api/v1/commerce/cart/items'],
  ['PUT', '/api/v1/commerce/cart/items/any-id'],
  ['DELETE', '/api/v1/commerce/cart/items/any-id'],
  ['POST', '/api/v1/commerce/orders'],
  ['POST', '/api/v1/commerce/orders/any-id/cancel'],
  ['POST', '/api/v1/fulfillment/orders'],
  ['POST', '/api/v1/rentals'],
  ['POST', '/api/v1/rentals/any-id/cancel'],
  ['POST', '/api/v1/staff/rentals/any-id/cancel'],
  ['POST', '/api/v1/commissions/withdrawals/any-id/cancel'],
  ['PATCH', '/api/v1/commissions/withdrawals/any-id/review-future'],
  ['POST', '/api/v1/staff/commissions/future-write'],
  ['POST', '/api/v1/staff/finance/reconciliation-runs'],
  ['POST', '/api/v1/staff/delivery-zones'],
  ['POST', '/api/v1/staff/inventory/food-stock/intake'],
  ['POST', '/api/v1/staff/inventory/food-stock/disposition'],
  ['POST', '/api/v1/staff/inventory/food-stock/movements'],
  ['POST', '/api/v1/staff/inventory/food-stock/physical-returns'],
  ['PATCH', '/api/v1/staff/inventory/food-stock/future-write'],
  ['POST', '/api/v1/payments/wechat'],
  ['POST', '/api/v1/staff/ai/jobs'],
  ['POST', '/api/v1/staff/ai/jobs/any-id/retry'],
  ['POST', '/api/v1/ai/story/works'],
  ['POST', '/api/v1/ai/story/works/any-id/generate'],
  ['POST', '/api/v1/ai/picture-books'],
  ['POST', '/api/v1/ai/picture-books/any-id/generate'],
  ['PATCH', '/api/v1/ai/picture-books/any-id/characters/any-character'],
  ['POST', '/api/v1/ai/picture-books/any-id/pages/any-page/illustrations'],
  ['POST', '/api/v1/ai/animations'],
  ['POST', '/api/v1/ai/animations/any-id/compositions'],
  ['DELETE', '/api/v1/ai/animations/any-id'],
] as const;

function fixture(environment: string) {
  const app = Fastify({ logger: false });
  const write = vi.fn(() => ({ written: true }));
  registerPublicLaunchWriteFreeze(app, environment);
  for (const [method, url] of consumerWrites) {
    app.route({
      method,
      url: url
        .replace('/any-id', '/:id')
        .replace('/any-character', '/:characterId')
        .replace('/any-page', '/:pageId'),
      handler: write,
    });
  }
  app.get('/api/v1/catalog/products', () => ({ products: [] }));
  app.get('/api/v1/commerce/orders', () => ({ orders: [] }));
  app.get('/api/v1/staff/inventory/food-stock', () => ({ items: [] }));
  app.post('/api/v1/fulfillment/quote', () => ({ quote: true }));
  app.get('/api/v1/ai/story/works', () => ({ works: [] }));
  app.get('/api/v1/ai/picture-books', () => ({ pictureBooks: [] }));
  app.get('/api/v1/ai/animations', () => ({ animations: [] }));
  app.post('/api/v1/staff/ai/jobs/:id/cancel', () => ({ cancelled: true }));
  return { app, write };
}

describe('production launch transaction freeze', () => {
  it.each(consumerWrites)('refuses %s %s before business writes', async (method, url) => {
    const { app, write } = fixture('production');
    try {
      const response = await app.inject({ method, url, payload: {} });
      expect(response.statusCode).toBe(503);
      expect(response.body).toContain('"code":"FEATURE_DISABLED"');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(write).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('keeps public reads and read-only quotes available', async () => {
    const { app, write } = fixture('production');
    try {
      for (const [method, url] of [
        ['GET', '/api/v1/catalog/products'],
        ['GET', '/api/v1/commerce/orders'],
        ['GET', '/api/v1/staff/inventory/food-stock'],
        ['POST', '/api/v1/fulfillment/quote'],
        ['GET', '/api/v1/ai/story/works'],
        ['GET', '/api/v1/ai/picture-books'],
        ['GET', '/api/v1/ai/animations'],
        ['POST', '/api/v1/staff/ai/jobs/any-id/cancel'],
      ] as const) {
        const response = await app.inject({
          method,
          url,
          payload: method === 'POST' ? {} : undefined,
        });
        expect(response.statusCode).toBe(200);
      }
      expect(write).not.toHaveBeenCalled();
    } finally {
      await app.close();
    }
  });

  it('preserves existing isolated staging transaction tests', async () => {
    const { app, write } = fixture('staging');
    try {
      for (const [method, url] of [
        ['POST', '/api/v1/rentals'],
        ['POST', '/api/v1/rentals/any-id/cancel'],
        ['DELETE', '/api/v1/commerce/cart/items/any-id'],
        ['POST', '/api/v1/staff/inventory/food-stock/intake'],
      ] as const) {
        const response = await app.inject({ method, url, payload: {} });
        expect(response.statusCode, url).toBe(200);
      }
      expect(write).toHaveBeenCalledTimes(4);
    } finally {
      await app.close();
    }
  });
});
