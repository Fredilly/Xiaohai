import { drizzle } from 'drizzle-orm/pg-proxy';
import { describe, expect, it } from 'vitest';
import { InventorySearchService } from '../src/inventory/inventory-service.js';

const storeId = '22222222-2222-4222-8222-222222222222';
const skuId = '33333333-3333-4333-8333-333333333333';

describe('public non-book inventory SQL boundary (offline)', () => {
  it('requires an exact store/SKU, active catalog and local price without making any writes', async () => {
    const captured: Array<{ sql: string; params: unknown[]; method: string }> = [];
    const db = drizzle((sql, params, method) => {
      captured.push({ sql, params, method });
      return Promise.resolve({ rows: [] });
    });
    const service = new InventorySearchService(
      db as unknown as ConstructorParameters<typeof InventorySearchService>[0],
    );

    expect(
      await service.searchPublicStoreProducts({ storeId, skuId, q: '饼干', limit: 2 }),
    ).toEqual({
      items: [],
    });
    expect(captured).toHaveLength(1);
    const { sql, params, method } = captured[0]!;
    expect(method).toBe('all');
    expect(sql).toContain('inner join "store_catalog_metadata"');
    expect(sql).toContain('"store_catalog_metadata"."store_id"');
    expect(sql).toContain('"store_catalog_metadata"."sku_id"');
    expect(sql).toContain('"store_catalog_metadata"."store_price_minor" is not null');
    expect(sql).toContain('"products"."book_edition_id" is null');
    expect(sql).toContain('"stores"."operational_status"');
    expect(sql).toContain('"regions"."operational_status"');
    expect(sql).toContain('"franchisees"."operational_status"');
    expect(sql).toContain('"skus"."id"');
    expect(sql).toContain('"store_inventory"."store_id"');
    expect(params).toContain(storeId);
    expect(params).toContain(skuId);
    expect(params).toContain('%饼干%');
    expect(params).toContain(2);
    expect(sql).not.toMatch(/\b(insert|update|delete|alter|create|drop)\s+/i);
  });
});
