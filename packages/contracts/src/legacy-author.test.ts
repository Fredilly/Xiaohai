import { describe, expect, it } from 'vitest';
import { catalogProductSchema } from './commerce.js';
import { publicInventoryItemSchema } from './inventory.js';

const productId = '11111111-1111-4111-8111-111111111111';
const storeId = '22222222-2222-4222-8222-222222222222';
const regionId = '33333333-3333-4333-8333-333333333333';

describe('legacy null-author contract', () => {
  it('accepts a book with a genuine null author in the public catalog contract', () => {
    const parsed = catalogProductSchema.parse({
      id: productId,
      name: 'Legacy book',
      description: null,
      coverUrl: null,
      title: 'Legacy title',
      author: null,
      isbn: null,
      publisher: null,
      skus: [],
    });
    expect(parsed.author).toBeNull();
  });

  it('accepts a null author for legacy physical stock and keeps it null', () => {
    const parsed = publicInventoryItemSchema.parse({
      book: {
        id: productId,
        title: 'Legacy title',
        author: null,
        isbn: null,
        publisher: null,
      },
      product: { id: productId, name: 'Legacy book', coverUrl: null },
      sku: { id: productId, code: 'SKU-1', name: 'Default', priceMinor: 1000 },
      store: {
        id: storeId,
        code: 'S-1',
        name: 'Store',
        region: {
          id: regionId,
          code: 'R-1',
          name: 'Region',
          countryCode: 'CN',
          countryName: 'China',
        },
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Address',
        latitude: 30.5,
        longitude: 104,
        phone: null,
        openingHoursText: null,
        services: [],
      },
      stock: { onHand: 1, reserved: 0, rentalReserved: 0, available: 1 },
      sellAvailable: true,
      rentAvailable: false,
    });
    expect(parsed.book.author).toBeNull();
  });
});
