import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { searchInventory, searchStoreProducts } from '../../services/inventory';
import { getStore } from '../../services/stores';

vi.mock('../../services/inventory', () => ({
  searchInventory: vi.fn(),
  searchStoreProducts: vi.fn(),
}));
vi.mock('../../services/stores', () => ({ getStore: vi.fn() }));
vi.mock('../../config', () => ({ isPublicTransactionEnabled: () => true }));

const inventory = vi.mocked(searchInventory);
const merchandise = vi.mocked(searchStoreProducts);
const storeRead = vi.mocked(getStore);
const navigateTo = vi.fn();
const setNavigationBarTitle = vi.fn();

const store = { id: 'store-a', name: '东门', latitude: 30.5, longitude: 104.1 };
const book = {
  store: { id: 'store-a' },
  book: { title: '测试书', author: '测试作者', isbn: '9780000000002' },
  sku: { id: 'sku-a', priceMinor: 100 },
  product: { id: 'product-a' },
  stock: { available: 2 },
  sellAvailable: true,
  rentAvailable: true,
};

type StorePage = {
  readSequence: number;
  inventorySequence: number;
  merchandiseSequence: number;
  wasHidden: boolean;
  pageClosed: boolean;
  data: {
    id: string;
    store: typeof store | null;
    loading: boolean;
    inventoryQuery: string;
    inventoryLoading: boolean;
    inventoryError: boolean;
    inventoryItems: Array<{
      key: string;
      productId: string;
      rentalQuery: string;
      rentAvailable: boolean;
      available: number;
      priceText: string;
    }>;
    merchandiseItems: Array<{
      key: string;
      productId: string;
      available: number;
      priceText: string;
    }>;
    merchandiseLoading: boolean;
    merchandiseError: boolean;
  };
  setData(patch: Record<string, unknown>): void;
  onLoad(query: Record<string, string>): void;
  onHide(): void;
  onShow(): void;
  onUnload(): void;
  onInventoryQueryInput(event: { detail: { value: string } }): void;
  searchStoreBooks(): void;
  openMerchandiseProduct(event: { currentTarget: { dataset: { id: string } } }): void;
  openInventoryProduct(event: { currentTarget: { dataset: { id: string } } }): void;
  openInventoryRental(event: { currentTarget: { dataset: { id: string } } }): void;
};

let definition: StorePage;
beforeAll(async () => {
  vi.stubGlobal('Page', (options: StorePage) => {
    definition = options;
  });
  vi.stubGlobal('wx', { navigateTo, setNavigationBarTitle });
  await import('./store-detail');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  storeRead.mockResolvedValue(store as never);
  inventory.mockResolvedValue([book] as never);
  merchandise.mockResolvedValue([]);
});

function page(): StorePage {
  return {
    ...definition,
    readSequence: 0,
    inventorySequence: 0,
    merchandiseSequence: 0,
    wasHidden: false,
    pageClosed: false,
    data: { ...definition.data, inventoryItems: [], merchandiseItems: [] },
    setData(patch) {
      Object.assign(this.data, patch);
    },
  };
}

describe('Public inventory in store detail', () => {
  it('shows only this store’s ordinary SKU price and opens its scoped product read', async () => {
    const storeId = '22222222-2222-4222-8222-222222222222';
    const skuId = '33333333-3333-4333-8333-333333333333';
    const productId = '55555555-5555-4555-8555-555555555555';
    storeRead.mockResolvedValueOnce({ ...store, id: storeId } as never);
    merchandise.mockResolvedValueOnce([
      {
        storeId,
        product: { id: productId, name: '饼干', coverUrl: null },
        sku: { id: skuId, code: 'FOOD-01', name: '盒装', priceMinor: 1290 },
        stock: { available: 3 },
        sellAvailable: false,
      },
    ]);
    const current = page();
    current.onLoad({ id: storeId });
    await vi.waitFor(() => expect(current.data.merchandiseItems).toHaveLength(1));
    expect(merchandise).toHaveBeenCalledExactlyOnceWith({ storeId, q: undefined, limit: 30 });
    expect(current.data.merchandiseItems[0]).toMatchObject({
      productId,
      available: 3,
      priceText: '¥12.90',
    });
    current.openMerchandiseProduct({ currentTarget: { dataset: { id: 'wrong-sku' } } });
    expect(navigateTo).not.toHaveBeenCalled();
    current.openMerchandiseProduct({ currentTarget: { dataset: { id: skuId } } });
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/product/product?id=${productId}&storeId=${storeId}&skuId=${skuId}`,
    });
  });

  it('does not expose ordinary merchandise returned for a different store', async () => {
    merchandise.mockResolvedValueOnce([
      {
        storeId: 'other-store',
        product: { id: 'product-b', name: '串店商品', coverUrl: null },
        sku: { id: 'sku-b', code: 'B', name: '单品', priceMinor: 100 },
        stock: { available: 9 },
        sellAvailable: true,
      },
    ]);
    const current = page();
    current.onLoad({ id: 'store-a' });
    await vi.waitFor(() => expect(current.data.merchandiseError).toBe(true));
    expect(current.data.merchandiseItems).toEqual([]);
    current.openMerchandiseProduct({ currentTarget: { dataset: { id: 'sku-b' } } });
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('drops merchandise responses that arrive after the store page is hidden', async () => {
    let resolveOld!: (value: Awaited<ReturnType<typeof searchStoreProducts>>) => void;
    merchandise.mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)));
    const current = page();
    current.onLoad({ id: 'store-a' });
    await vi.waitFor(() => expect(merchandise).toHaveBeenCalledOnce());
    current.onHide();
    resolveOld([
      {
        storeId: 'store-a',
        product: { id: 'product-a', name: '旧商品', coverUrl: null },
        sku: { id: 'sku-a', code: 'A', name: '单件', priceMinor: 990 },
        stock: { available: 1 },
        sellAvailable: true,
      },
    ]);
    await Promise.resolve();
    expect(current.data.merchandiseItems).toEqual([]);
    expect(current.data.merchandiseLoading).toBe(false);
    current.onShow();
    await vi.waitFor(() => expect(merchandise).toHaveBeenCalledTimes(2));
  });

  it('links only a listed rentable SKU to a store-scoped rental search', async () => {
    const storeId = '22222222-2222-4222-8222-222222222222';
    storeRead.mockResolvedValueOnce({ ...store, id: storeId } as never);
    inventory.mockResolvedValueOnce([{ ...book, store: { id: storeId } }] as never);
    const current = page();
    current.onLoad({ id: storeId });
    await vi.waitFor(() => expect(current.data.inventoryItems).toHaveLength(1));

    current.openInventoryRental({ currentTarget: { dataset: { id: 'unlisted-sku' } } });
    expect(navigateTo).not.toHaveBeenCalled();
    current.openInventoryRental({ currentTarget: { dataset: { id: 'sku-a' } } });
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/book-search/book-search?q=9780000000002&storeId=${storeId}&rentOnly=1`,
    });
    current.onHide();
    current.openInventoryRental({ currentTarget: { dataset: { id: 'sku-a' } } });
    expect(navigateTo).toHaveBeenCalledTimes(1);
  });

  it('reads stock scoped to the actual store and opens only a sellable listed product', async () => {
    const storeId = '22222222-2222-4222-8222-222222222222';
    const skuId = '33333333-3333-4333-8333-333333333333';
    const productId = '55555555-5555-4555-8555-555555555555';
    storeRead.mockResolvedValueOnce({ ...store, id: storeId } as never);
    inventory.mockResolvedValueOnce([
      {
        ...book,
        store: { id: storeId },
        sku: { ...book.sku, id: skuId },
        product: { id: productId },
      },
    ] as never);
    const current = page();
    current.onLoad({ id: storeId });
    await vi.waitFor(() => expect(current.data.inventoryItems).toHaveLength(1));

    expect(inventory).toHaveBeenCalledExactlyOnceWith({
      storeId,
      q: undefined,
      limit: 30,
    });
    expect(current.data.inventoryItems[0]).toMatchObject({
      productId,
      available: 2,
      priceText: '¥1.00',
    });
    current.openInventoryProduct({ currentTarget: { dataset: { id: 'unlisted-sku' } } });
    expect(navigateTo).not.toHaveBeenCalled();
    current.openInventoryProduct({ currentTarget: { dataset: { id: skuId } } });
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/product/product?id=${productId}&storeId=${storeId}&skuId=${skuId}`,
    });
  });

  it('opens an in-stock book detail even when it is not sellable and shows reference price', async () => {
    const storeId = '22222222-2222-4222-8222-222222222222';
    const skuId = '33333333-3333-4333-8333-333333333333';
    const productId = '55555555-5555-4555-8555-555555555555';
    storeRead.mockResolvedValueOnce({ ...store, id: storeId } as never);
    inventory.mockResolvedValueOnce([
      {
        ...book,
        store: { id: storeId },
        sku: { ...book.sku, id: skuId },
        product: { id: productId },
        stock: { available: 3 },
        sellAvailable: false,
        rentAvailable: false,
      },
    ] as never);
    const current = page();
    current.onLoad({ id: storeId });
    await vi.waitFor(() => expect(current.data.inventoryItems).toHaveLength(1));
    expect(current.data.inventoryItems[0]).toMatchObject({
      available: 3,
      rentAvailable: false,
      priceText: '¥1.00',
    });
    current.openInventoryProduct({ currentTarget: { dataset: { id: skuId } } });
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/product/product?id=${productId}&storeId=${storeId}&skuId=${skuId}`,
    });
  });

  it('fails closed if the inventory API returns another store’s stock', async () => {
    inventory.mockResolvedValueOnce([{ ...book, store: { id: 'store-b' } }] as never);
    const current = page();
    current.onLoad({ id: 'store-a' });
    await vi.waitFor(() => expect(current.data.inventoryError).toBe(true));
    expect(current.data.inventoryItems).toEqual([]);
    current.openInventoryProduct({ currentTarget: { dataset: { id: 'product-a' } } });
    expect(navigateTo).not.toHaveBeenCalled();
  });

  it('keeps the newest book query when responses complete out of order', async () => {
    const current = page();
    current.onLoad({ id: 'store-a' });
    await vi.waitFor(() => expect(current.data.inventoryItems).toHaveLength(1));

    let resolveOld!: (value: Awaited<ReturnType<typeof searchInventory>>) => void;
    inventory.mockImplementationOnce(() => new Promise((resolve) => (resolveOld = resolve)));
    inventory.mockResolvedValueOnce([]);
    current.onInventoryQueryInput({ detail: { value: '第一本' } });
    current.searchStoreBooks();
    current.onInventoryQueryInput({ detail: { value: '第二本' } });
    current.searchStoreBooks();
    await vi.waitFor(() => expect(current.data.inventoryLoading).toBe(false));
    resolveOld([book] as never);
    await Promise.resolve();
    expect(current.data.inventoryItems).toEqual([]);
    expect(inventory).toHaveBeenLastCalledWith({ storeId: 'store-a', q: '第二本', limit: 30 });
  });

  it('discards old results while hidden and refreshes on return without leaking stale stock', async () => {
    let resolve!: (value: Awaited<ReturnType<typeof searchInventory>>) => void;
    inventory.mockImplementationOnce(() => new Promise((accept) => (resolve = accept)));
    const current = page();
    current.onLoad({ id: 'store-a' });
    await vi.waitFor(() => expect(inventory).toHaveBeenCalledOnce());
    current.onHide();
    resolve([book] as never);
    await Promise.resolve();
    expect(current.data.inventoryItems).toEqual([]);
    expect(current.data.inventoryLoading).toBe(false);

    current.onShow();
    await vi.waitFor(() => expect(current.data.inventoryItems).toHaveLength(1));
    expect(inventory).toHaveBeenCalledTimes(2);
    current.onUnload();
    current.openInventoryProduct({ currentTarget: { dataset: { id: 'product-a' } } });
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
