import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { clearFailedShopCover } from './shop-display';

describe('shop cover error fallback', () => {
  it('labels unscoped catalog prices as reference prices even in the frozen release', () => {
    const template = readFileSync(new URL('./shop.wxml', import.meta.url), 'utf8');
    expect(template).toContain('{{item.displayPriceText}}');
    expect(template).toContain('商品展示参考价，实际售价以门店库存查询为准；在线购买暂未开放。');
  });

  const failedUrl = 'https://xiaohai-prod-assets.cd.bcebos.com/books/covers/missing.jpg';

  const products = [
    {
      id: 'book-one',
      title: 'PEW PEW TIGER',
      author: 'Original Author',
      displayCoverUrl: failedUrl,
      skus: [{ priceMinor: 1299 }],
    },
    {
      id: 'book-two',
      title: 'DoDo’s Hairy Day',
      author: 'Other Author',
      displayCoverUrl: 'https://cdn.example.com/other-cover.jpg',
      skus: [{ priceMinor: 2999 }],
    },
  ];

  it('clears only the failed cover while retaining full book data and other rows', () => {
    const updated = clearFailedShopCover(products, 0, 'book-one', failedUrl);
    expect(updated).not.toBe(products);
    expect(updated[0]).toEqual({ ...products[0], displayCoverUrl: '' });
    expect(updated[0]?.title).toBe('PEW PEW TIGER');
    expect(updated[0]?.author).toBe('Original Author');
    expect(updated[0]?.skus[0]?.priceMinor).toBe(1299);
    expect(updated[1]).toBe(products[1]);
    expect(products[0]?.displayCoverUrl).toBe(failedUrl);
  });

  it('tries remaining real gallery pictures in order without retrying a failed cover', () => {
    const rows = [
      {
        ...products[0]!,
        galleryUrls: [
          failedUrl,
          'https://cdn.example.com/valid-two.jpg',
          'https://cdn.example.com/valid-three.jpg',
        ],
      },
    ];
    const first = clearFailedShopCover(rows, 0, 'book-one', failedUrl);
    expect(first[0]?.displayCoverUrl).toBe('https://cdn.example.com/valid-two.jpg');
    expect(first[0]?.galleryUrls).toEqual([
      'https://cdn.example.com/valid-two.jpg',
      'https://cdn.example.com/valid-three.jpg',
    ]);
    const second = clearFailedShopCover(
      first,
      0,
      'book-one',
      'https://cdn.example.com/valid-two.jpg',
    );
    expect(second[0]?.displayCoverUrl).toBe('https://cdn.example.com/valid-three.jpg');
    const exhausted = clearFailedShopCover(
      second,
      0,
      'book-one',
      'https://cdn.example.com/valid-three.jpg',
    );
    expect(exhausted[0]?.displayCoverUrl).toBe('');
    expect(exhausted[0]?.galleryUrls).toEqual([]);
    expect(rows[0]?.displayCoverUrl).toBe(failedUrl);
  });

  it('ignores stale errors after search results reorder or replace a cover', () => {
    expect(clearFailedShopCover(products, 0, 'book-two', failedUrl)).toBe(products);
    expect(clearFailedShopCover(products, 0, 'book-one', 'https://cdn.example.com/old.jpg')).toBe(
      products,
    );
    expect(clearFailedShopCover(products, 1, 'book-one', failedUrl)).toBe(products);
  });

  it('ignores missing identity, blank URL, and invalid indexes', () => {
    expect(clearFailedShopCover(products, -1, 'book-one', failedUrl)).toBe(products);
    expect(clearFailedShopCover(products, Number.NaN, 'book-one', failedUrl)).toBe(products);
    expect(clearFailedShopCover(products, 5, 'book-one', failedUrl)).toBe(products);
    expect(clearFailedShopCover(products, 0, '', failedUrl)).toBe(products);
    expect(clearFailedShopCover(products, 0, 'book-one', '')).toBe(products);
  });
});
