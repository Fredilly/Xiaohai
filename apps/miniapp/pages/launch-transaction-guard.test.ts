import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('../config', () => ({ isPublicTransactionEnabled: () => false }));
vi.mock('../services/commerce', () => ({
  addCartItem: vi.fn(),
  cancelOrder: vi.fn(),
  getProduct: vi.fn(),
  listProducts: vi.fn(),
  getCart: vi.fn(),
  deleteCartItem: vi.fn(),
  updateCartItem: vi.fn(),
  listAddresses: vi.fn(),
}));
vi.mock('../services/fulfillment', () => ({
  createFulfillmentOrder: vi.fn(),
  quoteFulfillment: vi.fn(),
  randomClientRequestId: vi.fn(),
}));
vi.mock('../services/rental', () => ({
  createRental: vi.fn(),
  cancelRental: vi.fn(),
  getRental: vi.fn(),
  randomId: vi.fn(),
}));
vi.mock('../services/payments', () => ({ payOrder: vi.fn() }));
vi.mock('../utils/real-visuals', () => ({ resolveEditorialBookCover: () => '' }));

import { addCartItem, cancelOrder } from '../services/commerce';
import { createFulfillmentOrder } from '../services/fulfillment';
import { cancelRental, createRental } from '../services/rental';
import { payOrder } from '../services/payments';

type PageWithActions = Record<string, (...args: unknown[]) => unknown> & {
  data: Record<string, unknown>;
};
const definitions: PageWithActions[] = [];

beforeAll(async () => {
  vi.stubGlobal('Page', (definition: PageWithActions) => definitions.push(definition));
  await import('./product/product');
  await import('./cart/cart');
  await import('./checkout/checkout');
  await import('./book-search/book-search');
  await import('./order-detail/order-detail');
  await import('./rental-detail/rental-detail');
});

describe('published Mini Program direct-action guards', () => {
  it('disables transaction actions even on a deep-linked or stale page', async () => {
    expect(definitions).toHaveLength(6);
    const [product, cart, checkout, search, order, rentalDetail] = definitions as [
      PageWithActions,
      PageWithActions,
      PageWithActions,
      PageWithActions,
      PageWithActions,
      PageWithActions,
    ];
    for (const page of definitions) expect(page.data.transactionsEnabled).toBe(false);

    await product.add!.call(product, { currentTarget: { dataset: { sku: 'any' } } });
    cart.checkout!.call(cart);
    await checkout.create!.call(checkout);
    await search.reserveRental!.call(search, { currentTarget: { dataset: {} } });
    await order.pay!.call(order);
    await order.cancel!.call(order);
    await rentalDetail.cancel!.call(rentalDetail);

    expect(addCartItem).not.toHaveBeenCalled();
    expect(cancelOrder).not.toHaveBeenCalled();
    expect(createFulfillmentOrder).not.toHaveBeenCalled();
    expect(createRental).not.toHaveBeenCalled();
    expect(payOrder).not.toHaveBeenCalled();
    expect(cancelRental).not.toHaveBeenCalled();
  });
});
