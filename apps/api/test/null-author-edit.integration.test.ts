/**
 * Targeted regression for the frozen candidate: a legacy book with author NULL
 * must remain fully manageable (store price, title) and its stock adjustable.
 * Disposable local PostgreSQL only. Not part of the repository suite.
 */
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  bookEditions,
  books,
  products,
  regions,
  skus,
  staffAccounts,
  storeInventory,
  stores,
} from '@xiaohai/db';
import { storeCatalogEditRequestSchema } from '@xiaohai/contracts/commerce';
import { CatalogEditService } from '../src/commerce/catalog-edit-service.js';
import { StoreCatalogReadService } from '../src/commerce/store-catalog-read-service.js';
import { InventoryOperationsService } from '../src/inventory/inventory-operations-service.js';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const suite = owned ? describe : describe.skip;

suite('legacy NULL-author book remains manageable', () => {
  beforeAll(async () => {
    await owned!.start();
  }, 60_000);
  afterAll(async () => {
    await owned?.stop();
  });
  it('edits store price and title while keeping author NULL, and adjusts stock', async () => {
    const db = owned!.database.db;
    const marker = randomUUID().slice(0, 8);
    const [actor] = await db
      .insert(staffAccounts)
      .values({ loginIdentifier: `null-author-${marker}`, passwordHash: 'synthetic' })
      .returning();
    const [region] = await db
      .insert(regions)
      .values({
        code: `NULL-AUTHOR-R-${marker}`,
        name: 'Disposable region',
        countryCode: 'CN',
        countryName: 'China',
      })
      .returning();
    const [store] = await db
      .insert(stores)
      .values({
        regionId: region!.id,
        code: `NULL-AUTHOR-S-${marker}`,
        name: 'Disposable store',
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Disposable only',
        latitude: 30.5,
        longitude: 104,
      })
      .returning();
    const [book] = await db
      .insert(books)
      .values({ title: 'Legacy null-author book', author: null })
      .returning();
    const [edition] = await db
      .insert(bookEditions)
      .values({ bookId: book!.id, isbn: null, publisher: null })
      .returning();
    const [product] = await db
      .insert(products)
      .values({ name: 'Legacy null-author product', status: 'ACTIVE', bookEditionId: edition!.id })
      .returning();
    const [sku] = await db
      .insert(skus)
      .values({
        productId: product!.id,
        code: `NULL-AUTHOR-SKU-${marker}`,
        name: 'Standard',
        priceMinor: 1000,
        availableForSale: true,
      })
      .returning();
    await db.insert(storeInventory).values({ storeId: store!.id, skuId: sku!.id, onHand: 5 });

    const editor = new CatalogEditService(db, 'null-author-edit-preview-signing-secret-123');
    const reader = new StoreCatalogReadService(db);
    const base = {
      expectedProductVersion: 0,
      expectedSkuVersion: 0,
      expectedLocalVersion: 0,
      expectedBookVersion: 0,
      expectedEditionVersion: 0,
    };
    const priceInput = { ...base, priceMinor: 1250 };
    const preview = await editor.preview(store!.id, sku!.id, priceInput, actor!.id, 'STORE_ONLY');
    expect(preview.impact.sharedFields).toEqual([]);
    await editor.update(store!.id, sku!.id, actor!.id, randomUUID(), priceInput, 'STORE_ONLY');
    expect(await reader.get(store!.id, sku!.id)).toMatchObject({ priceMinor: 1250, author: null });

    // A title edit on the same book must not clear or fabricate the author.
    const titleInput = {
      ...base,
      expectedLocalVersion: 1,
      bookTitle: 'Legacy renamed book',
    };
    const titlePreview = await editor.preview(
      store!.id,
      sku!.id,
      titleInput,
      actor!.id,
      'STORE_ONLY',
    );
    expect(titlePreview.impact.sharedFields).toContain('bookTitle');
    await editor.update(
      store!.id,
      sku!.id,
      actor!.id,
      randomUUID(),
      titleInput,
      'STORE_ONLY',
      titlePreview.previewToken!,
    );
    const [afterTitle] = await db.select().from(books).where(eq(books.id, book!.id));
    expect(afterTitle).toMatchObject({ title: 'Legacy renamed book', author: null });

    // An empty author is still rejected by the shared contract.
    expect(storeCatalogEditRequestSchema.safeParse({ ...base, author: '' }).success).toBe(false);
    // A real author can still be supplied later.
    const authorInput = {
      ...base,
      expectedBookVersion: 1,
      expectedLocalVersion: 1,
      author: 'Real Author',
    };
    const authorPreview = await editor.preview(
      store!.id,
      sku!.id,
      authorInput,
      actor!.id,
      'STORE_ONLY',
    );
    await editor.update(
      store!.id,
      sku!.id,
      actor!.id,
      randomUUID(),
      authorInput,
      'STORE_ONLY',
      authorPreview.previewToken!,
    );
    const [afterAuthor] = await db.select().from(books).where(eq(books.id, book!.id));
    expect(afterAuthor!.author).toBe('Real Author');

    // Staff inventory adjustment is SKU/store based and must keep working.
    const operations = new InventoryOperationsService(db);
    const context = {
      staffAccountId: actor!.id,
      loginIdentifier: `null-author-${marker}`,
      permissions: ['inventory.adjust'],
      dataScopes: [{ type: 'STORE' as const, id: store!.id }],
    };
    const [balance] = await db
      .select()
      .from(storeInventory)
      .where(eq(storeInventory.skuId, sku!.id));
    const adjusted = await operations.adjust(context, {
      storeId: store!.id,
      skuId: sku!.id,
      expectedVersion: balance!.version,
      idempotencyKey: randomUUID(),
      reason: 'Targeted null-author regression',
      quantityDelta: 2,
    });
    expect(adjusted.quantityDelta).toBe(2);
    const [afterAdjust] = await db
      .select()
      .from(storeInventory)
      .where(eq(storeInventory.skuId, sku!.id));
    expect(afterAdjust!.onHand).toBe(7);
    const [finalBook] = await db.select().from(books).where(eq(books.id, book!.id));
    expect(finalBook!.author).toBe('Real Author');
  }, 120_000);
});
