import { describe, expect, it, vi } from 'vitest';
import { InventorySearchService } from '../src/inventory/inventory-service.js';

const bookId = '11111111-1111-4111-8111-111111111111';
const productId = '22222222-2222-4222-8222-222222222222';
const skuId = '33333333-3333-4333-8333-333333333333';
const storeId = '44444444-4444-4444-8444-444444444444';
const regionId = '55555555-5555-4555-8555-555555555555';

function publicBookService(coverUrl: string | null) {
  const rows = [
    {
      bookId,
      title: '小海找书',
      author: '小海',
      isbn: '9780000000002',
      publisher: '测试出版社',
      productId,
      productName: '图书',
      coverUrl,
      skuId,
      skuCode: 'BOOK-001',
      skuName: '单册',
      priceMinor: 1990,
      availableForSale: true,
      onHand: 3,
      reserved: 0,
      rentalReserved: 0,
      available: 3,
      storeId,
      storeCode: 'STORE-001',
      storeName: '胖竹书店',
      countryCode: 'CN',
      countryName: '中国',
      city: '成都',
      timezone: 'Asia/Shanghai',
      addressLine: '测试地址',
      latitude: 30.5,
      longitude: 104.1,
      phone: null,
      openingHoursText: null,
      services: [],
      regionId,
      regionCode: 'CD',
      regionName: '成都',
      regionCountryCode: 'CN',
      regionCountryName: '中国',
    },
  ];
  const query = {
    innerJoin: vi.fn(),
    leftJoin: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn().mockResolvedValue(rows),
  };
  query.innerJoin.mockReturnValue(query);
  query.leftJoin.mockReturnValue(query);
  query.where.mockReturnValue(query);
  query.orderBy.mockReturnValue(query);
  const db = { select: () => ({ from: () => query }) };
  return new InventorySearchService(
    db as unknown as ConstructorParameters<typeof InventorySearchService>[0],
  );
}

describe('public book search image policy', () => {
  it('never returns signed/private image sources from inventory search', async () => {
    for (const url of [
      'https://cdn.example.com/cover.png?token=private',
      'http://internal.local/cover.png',
      'https://user:pass@cdn.example.com/cover.png',
    ]) {
      const result = await publicBookService(url).searchPublicBooks({ storeId });
      expect(result.items).toHaveLength(1);
      expect(result.items[0]?.product.coverUrl).toBeNull();
    }
    const valid = 'https://cdn.example.com/cover.png';
    const result = await publicBookService(valid).searchPublicBooks({ storeId });
    expect(result.items[0]?.product.coverUrl).toBe(valid);
  });
});
