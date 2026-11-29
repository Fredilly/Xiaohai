import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { fail, registerCommerceRoutes } from './commerce-routes.js';
import { CommerceError } from './commerce-service.js';

describe('Commerce API public error boundary', () => {
  it('never exposes arbitrary CommerceError or infrastructure exception messages', async () => {
    const app = Fastify({ logger: false });
    app.get('/conflict', (request, reply) =>
      fail(
        request,
        reply,
        new CommerceError('CONFLICT', 'Internal ISBN constraint: user@example.com / host=db.prod'),
      ),
    );
    app.get('/invalid', (request, reply) =>
      fail(request, reply, new CommerceError('INVALID_INPUT', 'Private business-only detail')),
    );
    app.get('/internal', (request, reply) =>
      fail(request, reply, new Error('DATABASE_URL=postgresql://internal-secret')),
    );
    try {
      const expected = [
        ['/conflict', 409, 'CONFLICT', 'Commerce conflict'],
        ['/invalid', 400, 'INVALID_INPUT', 'Invalid catalog update'],
        ['/internal', 500, 'INTERNAL_ERROR', 'Internal server error'],
      ] as const;
      for (const [url, status, code, message] of expected) {
        const response = await app.inject({ method: 'GET', url });
        expect(response.statusCode).toBe(status);
        const body = response.json<{
          error: { code: string; message: string; requestId: string };
        }>();
        expect(body.error).toMatchObject({ code, message });
        expect(body.error.requestId).toBeTruthy();
        expect(response.body).not.toContain('db.prod');
        expect(response.body).not.toContain('Private business-only detail');
        expect(response.body).not.toContain('internal-secret');
      }
    } finally {
      await app.close();
    }
  });
});

describe('Authenticated cart store-price scope', () => {
  it('passes only a validated store UUID to the existing store-priced read model', async () => {
    const app = Fastify({ logger: false });
    const getCart = vi.fn(() => Promise.resolve({ items: [], subtotalMinor: 0 }));
    registerCommerceRoutes(app, {
      commerce: { getCart } as never,
      consumerSessions: {
        verify: (token: string) =>
          token === 'test-token' ? { consumerUserId: 'consumer-a' } : null,
      } as never,
      staffAuthorization: {} as never,
    });
    const storeId = '22222222-2222-4222-8222-222222222222';
    try {
      const anonymous = await app.inject({
        method: 'GET',
        url: `/api/v1/commerce/cart?storeId=${storeId}`,
      });
      expect(anonymous.statusCode).toBe(401);
      expect(getCart).not.toHaveBeenCalled();

      const valid = await app.inject({
        method: 'GET',
        url: `/api/v1/commerce/cart?storeId=${storeId}`,
        headers: { authorization: 'Bearer test-token' },
      });
      expect(valid.statusCode).toBe(200);
      expect(getCart).toHaveBeenCalledExactlyOnceWith('consumer-a', storeId);

      const invalid = await app.inject({
        method: 'GET',
        url: '/api/v1/commerce/cart?storeId=other-store',
        headers: { authorization: 'Bearer test-token' },
      });
      expect(invalid.statusCode).toBe(400);
      expect(getCart).toHaveBeenCalledTimes(1);

      const missing = await app.inject({
        method: 'GET',
        url: '/api/v1/commerce/cart',
        headers: { authorization: 'Bearer test-token' },
      });
      expect(missing.statusCode).toBe(200);
      expect(getCart).toHaveBeenLastCalledWith('consumer-a', undefined);

      const unknown = await app.inject({
        method: 'GET',
        url: `/api/v1/commerce/cart?storeId=${storeId}&crossStore=true`,
        headers: { authorization: 'Bearer test-token' },
      });
      expect(unknown.statusCode).toBe(400);
      expect(getCart).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});
