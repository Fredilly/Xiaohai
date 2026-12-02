import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const template = readFileSync(new URL('./book-search.wxml', import.meta.url), 'utf8');

describe('Book-search fulfillment entry', () => {
  it('links available listings to products while distinguishing preview purchase from release read-only mode', () => {
    expect(template).toContain('bindtap="openProduct"');
    expect(template).toContain('wx:if="{{item.sellAvailable}}"');
    expect(template).toContain('data-product-id="{{item.product.id}}"');
    expect(template).toContain('data-store-id="{{item.store.id}}"');
    expect(template).toContain('data-sku-id="{{item.sku.id}}"');
    expect(template).toContain("{{transactionsEnabled ? '购买' : '查看商品'}}");
    expect(template).toContain('购买会按该店的 SKU 和售价重新报价');
    expect(template).toContain('在线购买与租借预约暂未开放');
    expect(template).toContain('wx:if="{{transactionsEnabled && item.rentAvailable}}"');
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
