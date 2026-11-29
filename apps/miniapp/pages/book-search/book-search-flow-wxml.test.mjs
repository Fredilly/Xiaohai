import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const template = readFileSync(new URL('./book-search.wxml', import.meta.url), 'utf8');

describe('Book-search fulfillment entry', () => {
  it('directs available sale listings to the real product/cart/checkout flow', () => {
    expect(template).toContain('bindtap="openProduct"');
    expect(template).toContain('wx:if="{{item.sellAvailable}}"');
    expect(template).toContain('购买商品并加入购物车后，可在结算页选择门店和自提/配送方式');
    expect(template).not.toContain('showDeferredFlow');
  });

  it('exposes an actual cancel action while location is pending', () => {
    expect(template).toContain('wx:if="{{locationPending}}"');
    expect(template).toContain('bindtap="disableNearby">取消定位');
  });

  it('makes the scoped store filter explicit and offers a way to search all stores', () => {
    expect(template).toContain('wx:if="{{storeId}}"');
    expect(template).toContain('仅查看当前门店');
    expect(template).toContain('bindtap="clearStoreFilter"');
  });

  it('provides an explicit recovery action for malformed store links instead of a misleading empty result', () => {
    expect(template).toContain('wx:if="{{invalidStoreFilter}}"');
    expect(template).toContain('门店链接已失效');
    expect(template).toContain('bindtap="clearStoreFilter">改查全部门店');
    expect(template).toContain('bindtap="useNearby" disabled="{{invalidStoreFilter}}"');
  });
});
