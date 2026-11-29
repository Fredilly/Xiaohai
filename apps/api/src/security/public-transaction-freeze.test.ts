import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { registerPublicTransactionFreeze } from './public-transaction-freeze.js';

const consumerWrites = [
  ['POST', '/api/v1/commerce/cart/items'],
  ['PUT', '/api/v1/commerce/cart/items/any-id'],
  ['POST', '/api/v1/commerce/orders'],
  ['POST', '/api/v1/fulfillment/orders'],
  ['POST', '/api/v1/rentals'],
  ['POST', '/api/v1/payments/wechat'],
] as const;

function fixture(environment: string) {
  const app = Fastify({ logger: false });
  const write = vi.fn(() => ({ written: true }));
  registerPublicTransactionFreeze(app, environment);
  for (const [method, url] of consumerWrites) {
    app.route({ method, url: url.replace('/any-id', '/:id'), handler: write });
  }
  app.get('/api/v1/catalog/products', () => ({ products: [] }));
  app.get('/api/v1/commerce/orders', () => ({ orders: [] }));
  app.post('/api/v1/fulfillment/quote', () => ({ quote: true }));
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
        ['POST', '/api/v1/fulfillment/quote'],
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
      const response = await app.inject({ method: 'POST', url: '/api/v1/rentals', payload: {} });
      expect(response.statusCode).toBe(200);
      expect(write).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
