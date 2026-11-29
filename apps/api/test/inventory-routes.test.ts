import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { registerInventoryRoutes } from '../src/inventory/inventory-routes.js';
import type { InventorySearchService } from '../src/inventory/inventory-service.js';

const storeId = '11111111-1111-4111-8111-111111111111';
const skuId = '22222222-2222-4222-8222-222222222222';
const apps: FastifyInstance[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});

function fixture() {
  const app = Fastify({ logger: false });
  apps.push(app);
  const searchPublicBooks = vi.fn().mockResolvedValue({ items: [] });
  registerInventoryRoutes(app, {
    inventory: { searchPublicBooks } as unknown as InventorySearchService,
  });
  return { app, searchPublicBooks };
}

describe('public store-and-SKU inventory lookup (#208)', () => {
  it('passes an exact scoped SKU and bounded limit into the inventory service', async () => {
    const { app, searchPublicBooks } = fixture();
    const response = await app.inject({
      method: 'GET',
      url: `/api/v1/inventory/books?storeId=${storeId}&skuId=${skuId}&availability=SALE&limit=2`,
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ items: [] });
    expect(searchPublicBooks).toHaveBeenCalledExactlyOnceWith({
      storeId,
      skuId,
      availability: 'SALE',
      limit: 2,
    });
  });

  it('rejects unscoped, malformed or unrelated query params before inventory access', async () => {
    const { app, searchPublicBooks } = fixture();
    for (const query of [
      `skuId=${skuId}`,
      `storeId=${storeId}&skuId=not-a-uuid`,
      `storeId=${storeId}&skuId=${skuId}&unknown=1`,
      `storeId=${storeId}&skuId=${skuId}&limit=101`,
    ]) {
      const response = await app.inject(`/api/v1/inventory/books?${query}`);
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
    }
    expect(searchPublicBooks).not.toHaveBeenCalled();
  });
});
