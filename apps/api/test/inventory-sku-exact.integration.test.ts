import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bookEditions,
  books,
  products,
  regions,
  skus,
  storeCatalogMetadata,
  storeInventory,
  stores,
} from '@xiaohai/db';
import { publicInventoryQuerySchema } from '@xiaohai/contracts/inventory';
import { InventorySearchService } from '../src/inventory/inventory-service.js';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const suite = owned ? describe : describe.skip;

suite('book detail exact store/SKU lookup on an isolated PostgreSQL database', () => {
  beforeAll(async () => {
    await owned!.start();
  }, 60_000);
  afterAll(async () => {
    await owned?.stop();
  });

  it('does not lose the selected SKU to broad search limits or another store price', async () => {
    const db = owned!.database.db;
    const marker = randomUUID();
    const [region] = await db
      .insert(regions)
      .values({ code: marker, name: 'Synthetic', countryCode: 'CN', countryName: 'China' })
      .returning();
    const [firstStore, secondStore] = await db
      .insert(stores)
      .values(
        ['A', 'B'].map((suffix) => ({
          code: marker + suffix,
          name: 'Synthetic ' + suffix,
          regionId: region!.id,
          countryCode: 'CN',
          countryName: 'China',
          city: 'Chengdu',
          timezone: 'Asia/Shanghai',
          addressLine: 'Synthetic only',
          latitude: 30,
          longitude: 104,
        })),
      )
      .returning();
    const [book] = await db
      .insert(books)
      .values({ title: 'Same title for two SKUs', author: 'Synthetic' })
      .returning();
    const [edition] = await db
      .insert(bookEditions)
      .values({ bookId: book!.id, isbn: null, publisher: 'Synthetic' })
      .returning();
    const [product] = await db
      .insert(products)
      .values({ bookEditionId: edition!.id, name: 'Same title for two SKUs', status: 'ACTIVE' })
      .returning();
    const [firstSku, secondSku] = await db
      .insert(skus)
      .values([
        {
          productId: product!.id,
          code: marker + '-A',
          name: 'A',
          priceMinor: 2000,
          availableForSale: true,
        },
        {
          productId: product!.id,
          code: marker + '-B',
          name: 'B',
          priceMinor: 3000,
          availableForSale: true,
        },
      ])
      .returning();
    await db.insert(storeInventory).values([
      { storeId: firstStore!.id, skuId: firstSku!.id, onHand: 4 },
      { storeId: firstStore!.id, skuId: secondSku!.id, onHand: 5 },
      { storeId: secondStore!.id, skuId: firstSku!.id, onHand: 0 },
    ]);
    await db
      .update(storeCatalogMetadata)
      .set({ storePriceMinor: 1500 })
      .where(eq(storeCatalogMetadata.storeId, firstStore!.id));

    const search = new InventorySearchService(db);
    const first = await search.searchPublicBooks(
      publicInventoryQuerySchema.parse({
        storeId: firstStore!.id,
        skuId: firstSku!.id,
        availability: 'SALE',
        limit: 1,
      }),
    );
    expect(first.items).toHaveLength(1);
    expect(first.items[0]).toMatchObject({
      store: { id: firstStore!.id },
      product: { id: product!.id },
      sku: { id: firstSku!.id, priceMinor: 1500 },
      stock: { available: 4 },
    });

    const other = await search.searchPublicBooks(
      publicInventoryQuerySchema.parse({ storeId: firstStore!.id, skuId: secondSku!.id, limit: 1 }),
    );
    expect(other.items).toHaveLength(1);
    expect(other.items[0]?.sku.id).toBe(secondSku!.id);

    const soldOut = await search.searchPublicBooks(
      publicInventoryQuerySchema.parse({ storeId: secondStore!.id, skuId: firstSku!.id }),
    );
    expect(soldOut.items).toHaveLength(0);
  });
});
