import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const template = readFileSync(new URL('./store-detail.wxml', import.meta.url), 'utf8');

describe('Store detail public book stock surface', () => {
  it('wires a store-scoped read action and labels the partial results accurately', () => {
    expect(template).toContain('本店有货图书');
    expect(template).toContain('最多显示 30 条');
    expect(template).toContain('bindconfirm="searchStoreBooks"');
    expect(template).toContain('bindtap="searchStoreBooks"');
    expect(template).toContain('bindtap="openInventoryProduct"');
    expect(template).toContain('本店参考价 · {{item.priceText}}');
    expect(template).toContain('data-id="{{item.key}}" bindtap="openInventoryProduct"');
    expect(template).toContain('库存暂时无法获取，请重试');
  });

  it('offers rental navigation only for rentable listings and binds the exact SKU', () => {
    expect(template).toContain('wx:if="{{item.rentAvailable}}"');
    expect(template).toContain('支持到店租借');
    expect(template).toContain('wx:if="{{transactionsEnabled && item.rentAvailable}}"');
    expect(template).toContain('data-id="{{item.key}}" bindtap="openInventoryRental"');
    expect(template).toContain('去找书预约');
  });
});
