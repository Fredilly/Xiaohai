import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { addCartItem } from '../../services/commerce';
import { consumerToken } from '../../services/consumer-session';
import { InventoryApiError, searchInventory, searchStoreProducts } from '../../services/inventory';

const mocks = vi.hoisted(() => ({ getProduct: vi.fn() }));
vi.mock('../../services/commerce', () => ({ getProduct: mocks.getProduct, addCartItem: vi.fn() }));
vi.mock('../../services/consumer-session', () => ({ consumerToken: vi.fn() }));
vi.mock('../../config', () => ({ isPublicTransactionEnabled: () => true }));
vi.mock('../../services/inventory', () => ({
  InventoryApiError: class extends Error {
    constructor(
      readonly statusCode: number,
      readonly apiCode: string | undefined,
    ) {
      super(`Inventory API ${statusCode}`);
    }
  },
  searchInventory: vi.fn(),
  searchStoreProducts: vi.fn(),
}));
vi.mock('../../utils/real-visuals', () => ({
  resolveEditorialBookCover: (_title: string, url: string | null) => url ?? '',
}));

type Detail = {
  id: string;
  displayCoverUrl?: string;
  gallery: Array<{ key: number; url: string }>;
  skus?: Array<{ id: string; availableForSale: boolean }>;
};
type PageConfig = {
  addInFlight: boolean;
  readSequence: number;
  wasHidden: boolean;
  pageClosed: boolean;
  invalidStoreContext: boolean;
  reloadOnShow: boolean;
  pendingCartReview: boolean;
  data: { product: Detail | null; [key: string]: unknown };
  setData(changes: Record<string, unknown>): void;
  load(id: string): Promise<void>;
  onLoad(query: Record<string, string | undefined>): void;
  onShow(): void;
  onHide(): void;
  onUnload(): void;
  coverError(event: WechatMiniprogram.TouchEvent): void;
  galleryError(event: WechatMiniprogram.TouchEvent): void;
  add(event: WechatMiniprogram.TouchEvent): Promise<void>;
  openCart(): void;
};
let definition: PageConfig;

beforeAll(async () => {
  vi.stubGlobal('Page', (page: PageConfig) => {
    definition = page;
  });
  await import('./product');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(consumerToken).mockReturnValue('account-a');
});

function makePage() {
  const instance: PageConfig = {
    ...definition,
    addInFlight: false,
    readSequence: 0,
    wasHidden: false,
    pageClosed: false,
    invalidStoreContext: false,
    reloadOnShow: false,
    pendingCartReview: false,
    data: { ...definition.data },
    setData(changes) {
      for (const [field, value] of Object.entries(changes)) {
        if (field === 'product.gallery') {
          if (instance.data.product) instance.data.product.gallery = value as Detail['gallery'];
        } else if (field === 'product.displayCoverUrl') {
          if (instance.data.product) instance.data.product.displayCoverUrl = String(value);
        } else {
          instance.data[field] = value;
        }
      }
    },
  };
  return instance;
}

const scopedIds = {
  productId: '55555555-5555-4555-8555-555555555555',
  skuId: '33333333-3333-4333-8333-333333333333',
  storeId: '22222222-2222-4222-8222-222222222222',
};

function scopedProduct() {
  return {
    id: scopedIds.productId,
    name: '门店在售测试书',
    title: '门店在售测试书',
    isbn: '9780000000002',
    description: null,
    author: null,
    publisher: null,
    coverUrl: null,
    mediaUrls: [],
    skus: [
      {
        id: scopedIds.skuId,
        code: 'BOOK-TEST',
        name: '标准版',
        priceMinor: 2500,
        availableForSale: true,
      },
      {
        id: '66666666-6666-4666-8666-666666666666',
        code: 'BOOK-OTHER',
        name: '非当前门店规格',
        priceMinor: 3000,
        availableForSale: true,
      },
    ],
  };
}

function scopedInventory() {
  return {
    store: { id: scopedIds.storeId },
    product: { id: scopedIds.productId },
    sku: { id: scopedIds.skuId, priceMinor: 100 },
    stock: { available: 2 },
    sellAvailable: true,
  };
}

function failedImage(productId: string, index: number, src: string) {
  return {
    currentTarget: { dataset: { id: productId, index, src } },
  } as unknown as WechatMiniprogram.TouchEvent;
}

describe('product detail media gallery (#208)', () => {
  it('uses exact non-book store stock and price without enabling deferred food purchasing', async () => {
    const product = {
      ...scopedProduct(),
      name: '预包装饼干',
      title: null,
      author: null,
      isbn: null,
      publisher: null,
      skus: scopedProduct().skus.map((sku) => ({ ...sku, availableForSale: false })),
    };
    mocks.getProduct.mockResolvedValueOnce(product);
    vi.mocked(searchStoreProducts).mockResolvedValueOnce([
      {
        storeId: scopedIds.storeId,
        product: { id: scopedIds.productId, name: '预包装饼干', coverUrl: null },
        sku: { id: scopedIds.skuId, code: 'BOOK-TEST', name: '盒装', priceMinor: 1390 },
        stock: { available: 2 },
        sellAvailable: false,
      },
    ]);
    const page = makePage();
    page.data.id = scopedIds.productId;
    page.data.storeId = scopedIds.storeId;
    page.data.sourceSkuId = scopedIds.skuId;
    await page.load.call(page, scopedIds.productId);
    expect(searchStoreProducts).toHaveBeenCalledExactlyOnceWith({
      storeId: scopedIds.storeId,
      skuId: scopedIds.skuId,
      limit: 2,
    });
    expect(searchInventory).not.toHaveBeenCalled();
    expect(page.data.product?.skus).toMatchObject([
      { id: scopedIds.skuId, priceMinor: 1390, availableForSale: false },
    ]);
    expect(page.data.storeStockText).toContain('2 件');
  });

  it('does not repeat the first gallery photo when it also supplies the missing main cover', async () => {
    mocks.getProduct.mockResolvedValueOnce({
      id: 'product-with-gallery-only',
      name: '仅有详情图片的商品',
      title: null,
      author: null,
      isbn: null,
      publisher: null,
      coverUrl: null,
      mediaUrls: [
        'https://bos.example.com/cover-from-gallery.jpg',
        'https://bos.example.com/detail.jpg',
        'https://bos.example.com/detail.jpg',
      ],
      skus: [],
    });
    const page = makePage();
    page.data.id = 'product-with-gallery-only';
    await page.load.call(page, 'product-with-gallery-only');
    expect(page.data.product?.displayCoverUrl).toBe(
      'https://bos.example.com/cover-from-gallery.jpg',
    );
    expect(page.data.product?.gallery).toEqual([
      { key: 0, url: 'https://bos.example.com/detail.jpg' },
    ]);
  });

  it('never exposes invalid or signed historical media URLs in the detail gallery', async () => {
    mocks.getProduct.mockResolvedValueOnce({
      id: 'product-with-unusable-media',
      name: '商品相册校验',
      title: null,
      author: null,
      isbn: null,
      publisher: null,
      coverUrl: null,
      mediaUrls: [
        'https://localhost/private.jpg',
        'https://cdn.example.com/image.jpg?token=private',
        'http://cdn.example.com/old.jpg',
        ' https://cdn.example.com/valid.jpg ',
        'https://cdn.example.com/detail.jpg',
      ],
      skus: [],
    });
    const page = makePage();
    page.data.id = 'product-with-unusable-media';
    await page.load.call(page, 'product-with-unusable-media');
    expect(page.data.product?.displayCoverUrl).toBe('https://cdn.example.com/valid.jpg');
    expect(page.data.product?.gallery).toEqual([
      { key: 0, url: 'https://cdn.example.com/detail.jpg' },
    ]);
  });

  it('uses the next gallery image if the real main cover fails, without cycling failed URLs', async () => {
    mocks.getProduct.mockResolvedValueOnce({
      id: 'product-with-fallback',
      name: '有备用图片的商品',
      title: null,
      author: null,
      isbn: null,
      publisher: null,
      coverUrl: 'https://cdn.example.com/broken.jpg',
      mediaUrls: [
        'https://cdn.example.com/backup-one.jpg',
        'https://cdn.example.com/backup-two.jpg',
      ],
      skus: [],
    });
    const page = makePage();
    page.data.id = 'product-with-fallback';
    await page.load.call(page, 'product-with-fallback');
    page.coverError.call(
      page,
      failedImage('product-with-fallback', 0, 'https://cdn.example.com/broken.jpg'),
    );
    expect(page.data.product?.displayCoverUrl).toBe('https://cdn.example.com/backup-one.jpg');
    page.coverError.call(
      page,
      failedImage('product-with-fallback', 0, 'https://cdn.example.com/backup-one.jpg'),
    );
    expect(page.data.product?.displayCoverUrl).toBe('https://cdn.example.com/backup-two.jpg');
    page.coverError.call(
      page,
      failedImage('product-with-fallback', 0, 'https://cdn.example.com/backup-two.jpg'),
    );
    expect(page.data.product?.displayCoverUrl).toBe('');
    page.coverError.call(
      page,
      failedImage('product-with-fallback', 0, 'https://cdn.example.com/broken.jpg'),
    );
    expect(page.data.product?.displayCoverUrl).toBe('');
  });

  it('keeps the originating store in the cart link after a store-scoped product read', async () => {
    const navigateTo = vi.fn();
    vi.stubGlobal('wx', { navigateTo });
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory).mockResolvedValueOnce([scopedInventory()] as never);
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(current.data.product?.skus).toHaveLength(1));
    current.openCart.call(current);
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/cart/cart?storeId=${scopedIds.storeId}`,
    });
  });

  it('uses the selected store SKU and local price for linked book inventory, not global SKU prices', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory).mockResolvedValueOnce([scopedInventory()] as never);
    const current = makePage();
    current.onLoad.call(current, {
      id: scopedIds.productId,
      storeId: scopedIds.storeId,
      skuId: scopedIds.skuId,
    });
    await vi.waitFor(() => expect(current.data.product?.skus).toHaveLength(1));
    expect(searchInventory).toHaveBeenCalledExactlyOnceWith({
      storeId: scopedIds.storeId,
      skuId: scopedIds.skuId,
      limit: 2,
    });
    expect(current.data.product?.skus).toMatchObject([
      { id: scopedIds.skuId, priceMinor: 100, availableForSale: true },
    ]);
    expect(current.data.storeInventoryMessage).toBe('');
    await current.add.call(current, {
      currentTarget: { dataset: { sku: scopedIds.skuId } },
    } as never);
    expect(addCartItem).toHaveBeenCalledExactlyOnceWith(scopedIds.skuId, 1);
  });

  it('safely reads the exact local SKU from an older Staging API that rejects the new selector', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory)
      .mockRejectedValueOnce(new InventoryApiError(400, 'INVALID_REQUEST'))
      .mockResolvedValueOnce([
        { ...scopedInventory(), sku: { id: 'different-sku', priceMinor: 999 } },
        scopedInventory(),
      ] as never);
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(current.data.product?.skus).toHaveLength(1));
    expect(searchInventory).toHaveBeenNthCalledWith(1, {
      storeId: scopedIds.storeId,
      skuId: scopedIds.skuId,
      limit: 2,
    });
    expect(searchInventory).toHaveBeenNthCalledWith(2, {
      storeId: scopedIds.storeId,
      q: 'BOOK-TEST',
      limit: 100,
    });
    expect(current.data.product?.skus).toMatchObject([{ id: scopedIds.skuId, priceMinor: 100 }]);
  });

  it('never retries unrelated API failures or unexpected 400 validation errors as legacy support', async () => {
    for (const error of [
      new InventoryApiError(403, 'FORBIDDEN'),
      new InventoryApiError(500, 'INTERNAL_ERROR'),
      new InventoryApiError(400, 'OTHER_VALIDATION_ERROR'),
    ]) {
      vi.clearAllMocks();
      mocks.getProduct.mockResolvedValueOnce(scopedProduct());
      vi.mocked(searchInventory).mockRejectedValueOnce(error);
      const current = makePage();
      current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
      await vi.waitFor(() => expect(current.data.loading).toBe(false));
      expect(current.data.product).toBeNull();
      expect(current.data.error).toBe(true);
      expect(searchInventory).toHaveBeenCalledOnce();
    }
  });

  it('fails closed on cross-store or mismatched-product legacy fallback results', async () => {
    for (const rows of [
      [{ ...scopedInventory(), store: { id: 'other-store' } }],
      [{ ...scopedInventory(), product: { id: 'another-product' } }],
      [scopedInventory(), scopedInventory()],
    ]) {
      vi.clearAllMocks();
      mocks.getProduct.mockResolvedValueOnce(scopedProduct());
      vi.mocked(searchInventory)
        .mockRejectedValueOnce(new InventoryApiError(400, 'INVALID_REQUEST'))
        .mockResolvedValueOnce(rows as never);
      const current = makePage();
      current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
      await vi.waitFor(() => expect(current.data.loading).toBe(false));
      expect(current.data.product).toBeNull();
      expect(current.data.error).toBe(true);
      expect(addCartItem).not.toHaveBeenCalled();
    }
  });

  it('keeps purchase unavailable if bounded legacy search cannot locate the exact SKU', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory)
      .mockRejectedValueOnce(new InventoryApiError(400, 'INVALID_REQUEST'))
      .mockResolvedValueOnce([]);
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(current.data.loading).toBe(false));
    expect(current.data.error).toBe(false);
    expect(current.data.product?.skus).toEqual([]);
    expect(current.data.storeInventoryMessage).toContain('暂无公开库存或参考价');
  });

  it('never falls back to global catalog pricing after an invalid store link, including on return', async () => {
    const current = makePage();
    current.onLoad.call(current, {
      id: scopedIds.productId,
      storeId: scopedIds.storeId,
      skuId: 'malformed-sku',
    });
    expect(current.data.error).toBe(true);
    expect(current.data.accessMessage).toContain('参数无效');
    current.onHide.call(current);
    current.onShow.call(current);
    await current.load.call(current, scopedIds.productId);
    expect(mocks.getProduct).not.toHaveBeenCalled();
    expect(searchInventory).not.toHaveBeenCalled();
    expect(current.data.product).toBeNull();
  });

  it('rejects inventory returned for another store instead of showing an unverified price', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory).mockResolvedValueOnce([
      { ...scopedInventory(), store: { id: 'other-store' } },
    ] as never);
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(current.data.loading).toBe(false));
    expect(current.data.error).toBe(true);
    expect(current.data.product).toBeNull();
    expect(addCartItem).not.toHaveBeenCalled();
  });

  it('rejects the wrong SKU or product in a supposedly exact store inventory reply', async () => {
    for (const malformed of [
      { ...scopedInventory(), sku: { id: 'other', priceMinor: 1 } },
      { ...scopedInventory(), product: { id: 'other' } },
    ]) {
      mocks.getProduct.mockResolvedValueOnce(scopedProduct());
      vi.mocked(searchInventory).mockResolvedValueOnce([malformed] as never);
      const current = makePage();
      current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
      await vi.waitFor(() => expect(current.data.loading).toBe(false));
      expect(current.data.error).toBe(true);
      expect(current.data.product).toBeNull();
    }
  });

  it('hides buy options when a store no longer has the linked SKU available', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory).mockResolvedValueOnce([]);
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(current.data.loading).toBe(false));
    expect(current.data.error).toBe(false);
    expect(current.data.product?.skus).toEqual([]);
    expect(current.data.storeInventoryMessage).toContain('暂无公开库存或参考价');
    await current.add.call(current, {
      currentTarget: { dataset: { sku: scopedIds.skuId } },
    } as never);
    expect(addCartItem).not.toHaveBeenCalled();
  });

  it('shows a non-sale in-stock book with store quantity but cannot add it to the cart', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    vi.mocked(searchInventory).mockResolvedValueOnce([
      {
        ...scopedInventory(),
        sku: { ...scopedInventory().sku, availableForSale: false },
        sellAvailable: false,
      },
    ] as never);
    const current = makePage();
    current.onLoad.call(current, {
      id: scopedIds.productId,
      storeId: scopedIds.storeId,
      skuId: scopedIds.skuId,
    });
    await vi.waitFor(() => expect(current.data.product?.skus).toHaveLength(1));
    expect(current.data.product?.skus?.[0]).toMatchObject({ availableForSale: false });
    expect(current.data.storeStockText).toContain('2 本');
    await current.add.call(current, {
      currentTarget: { dataset: { sku: scopedIds.skuId } },
    } as never);
    expect(addCartItem).not.toHaveBeenCalled();
  });

  it('discards an in-flight store inventory result when the page is hidden', async () => {
    mocks.getProduct.mockResolvedValueOnce(scopedProduct());
    let releaseInventory!: (rows: Awaited<ReturnType<typeof searchInventory>>) => void;
    vi.mocked(searchInventory).mockImplementationOnce(
      () => new Promise((resolve) => (releaseInventory = resolve)),
    );
    const current = makePage();
    current.onLoad.call(current, { id: scopedIds.productId, ...scopedIds });
    await vi.waitFor(() => expect(searchInventory).toHaveBeenCalledOnce());
    current.onHide.call(current);
    releaseInventory([scopedInventory()] as never);
    await Promise.resolve();
    expect(current.data.product).toBeNull();
    expect(current.data.loading).toBe(false);
  });

  it('shows ordered detail media once without repeating the main cover', async () => {
    mocks.getProduct.mockResolvedValue({
      id: 'product-1',
      name: '真实食品',
      title: null,
      isbn: null,
      publisher: null,
      coverUrl: 'https://bos.example.com/main.jpg',
      mediaUrls: [
        'https://bos.example.com/main.jpg',
        'https://bos.example.com/detail-1.jpg',
        'https://bos.example.com/detail-1.jpg',
        'http://insecure.example.com/ignored.jpg',
        'https://bos.example.com/detail-2.jpg',
      ],
      skus: [],
    });
    const page = makePage();
    page.data.id = 'product-1';
    await page.load.call(page, 'product-1');
    expect(page.data.product?.gallery).toEqual([
      { key: 0, url: 'https://bos.example.com/detail-1.jpg' },
      { key: 1, url: 'https://bos.example.com/detail-2.jpg' },
    ]);

    page.galleryError.call(page, failedImage('product-1', 0, 'https://bos.example.com/old.jpg'));
    page.galleryError.call(
      page,
      failedImage('different-product', 0, 'https://bos.example.com/detail-1.jpg'),
    );
    expect(page.data.product?.gallery[0]?.url).toBe('https://bos.example.com/detail-1.jpg');

    page.galleryError.call(
      page,
      failedImage('product-1', 0, 'https://bos.example.com/detail-1.jpg'),
    );
    expect(page.data.product?.gallery).toEqual([
      { key: 0, url: '' },
      { key: 1, url: 'https://bos.example.com/detail-2.jpg' },
    ]);
  });

  it('does not expose fake ISBN placeholders on non-book products', () => {
    const template = readFileSync(new URL('./product.wxml', import.meta.url), 'utf8');
    expect(template).toContain('wx:if="{{product.isbn || product.publisher}}"');
    expect(template).not.toContain("product.isbn || '—'");
    expect(template).toContain('binderror="galleryError"');
    expect(template).toContain('wx:if="{{item.url}}"');
    expect(template).toContain('wx:if="{{storeId}}"');
    expect(template).toContain('以下为当前门店的参考售价，在线购买暂未开放。');
    expect(template).toContain('以下为商品参考价，实际售价以所选门店为准。');
  });

  it('blocks double taps while a cart add is pending and preserves uncertain-write feedback', async () => {
    let rejectWrite: (reason: Error) => void = () => {};
    vi.mocked(addCartItem).mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectWrite = reject;
        }),
    );
    const page = makePage();
    page.data.product = {
      id: 'product-1',
      gallery: [],
      skus: [{ id: 'sku-1', availableForSale: true }],
    };
    const event = {
      currentTarget: { dataset: { sku: 'sku-1' } },
    } as unknown as WechatMiniprogram.TouchEvent;
    const first = page.add.call(page, event);
    await page.add.call(page, event);
    expect(addCartItem).toHaveBeenCalledTimes(1);
    expect(page.data.addingSku).toBe('sku-1');
    rejectWrite(new Error('network timeout'));
    await first;
    expect(page.data.addingSku).toBe('');
    expect(page.data.message).toContain('未确认');
  });

  it('does not send an add-to-cart request from a signed-out session', async () => {
    const current = makePage();
    current.data.product = {
      id: 'product-a',
      gallery: [],
      skus: [{ id: 'sku-a', availableForSale: true }],
    };
    vi.mocked(consumerToken).mockReturnValue('');
    await current.add.call(current, {
      currentTarget: { dataset: { sku: 'sku-a' } },
    } as never);
    expect(addCartItem).not.toHaveBeenCalled();
    expect(current.data.message).toContain('请先微信登录');
  });

  it('does not claim that the new account received an old account cart write', async () => {
    let release: () => void = () => {};
    vi.mocked(addCartItem).mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const current = makePage();
    current.data.product = {
      id: 'product-a',
      gallery: [],
      skus: [{ id: 'sku-a', availableForSale: true }],
    };
    const pending = current.add.call(current, {
      currentTarget: { dataset: { sku: 'sku-a' } },
    } as never);
    vi.mocked(consumerToken).mockReturnValue('account-b');
    release();
    await pending;
    expect(current.data.message).not.toBe('已加入购物车');
    expect(current.data.message).toContain('登录状态已变化');
    expect(addCartItem).toHaveBeenCalledOnce();
  });

  it('resumes with fresh product data and prompts cart review after a hidden write', async () => {
    let release: () => void = () => {};
    vi.mocked(addCartItem).mockImplementationOnce(
      () => new Promise<void>((resolve) => (release = resolve)),
    );
    const current = makePage();
    current.data.id = 'product-a';
    current.data.product = {
      id: 'product-a',
      gallery: [],
      skus: [{ id: 'sku-a', availableForSale: true }],
    };
    const pending = current.add.call(current, {
      currentTarget: { dataset: { sku: 'sku-a' } },
    } as never);
    current.onHide.call(current);
    expect(current.data.product).toBeNull();
    mocks.getProduct.mockResolvedValueOnce({
      id: 'product-a',
      coverUrl: null,
      mediaUrls: [],
      name: '更新后的价格',
      skus: [],
    });
    current.onShow.call(current);
    await vi.waitFor(() => expect(current.data.product?.id).toBe('product-a'));
    release();
    await pending;
    expect(current.data.message).toContain('核对');
    expect(current.data.message).not.toBe('已加入购物车');
  });

  it('never publishes a product response or cart result into an unloaded page', async () => {
    let releaseRead: (product: unknown) => void = () => {};
    mocks.getProduct.mockImplementationOnce(
      () => new Promise((resolve) => (releaseRead = resolve)),
    );
    const current = makePage();
    current.data.id = 'product-a';
    const reading = current.load.call(current, 'product-a');
    current.onUnload.call(current);
    releaseRead({ id: 'product-a', skus: [] });
    await reading;
    expect(current.data.product).toBeNull();
    current.onShow.call(current);
    expect(mocks.getProduct).toHaveBeenCalledOnce();
  });
});
