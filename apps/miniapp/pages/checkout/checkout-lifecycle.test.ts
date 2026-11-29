import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { consumerToken } from '../../services/consumer-session';
import { listAddresses } from '../../services/commerce';
import { getStore, listStores } from '../../services/stores';
import { createFulfillmentOrder, quoteFulfillment } from '../../services/fulfillment';

vi.mock('../../services/consumer-session', () => ({ consumerToken: vi.fn() }));
vi.mock('../../config', () => ({ isPublicTransactionEnabled: () => true }));
vi.mock('../../services/commerce', () => ({ listAddresses: vi.fn() }));
vi.mock('../../services/stores', () => ({ listStores: vi.fn(), getStore: vi.fn() }));
vi.mock('../../services/fulfillment', () => ({
  createFulfillmentOrder: vi.fn(),
  quoteFulfillment: vi.fn(),
  randomClientRequestId: () => 'original-request-key',
}));

const token = vi.mocked(consumerToken);
const addresses = vi.mocked(listAddresses);
const stores = vi.mocked(listStores);
const storeDetail = vi.mocked(getStore);
const quote = vi.mocked(quoteFulfillment);
const create = vi.mocked(createFulfillmentOrder);
const redirectTo = vi.fn();
const navigateTo = vi.fn();
const switchTab = vi.fn();
const priced = {
  method: 'PICKUP',
  store: { id: 'store-a', name: '东门' },
  subtotalMinor: 1000,
  deliveryFeeMinor: 0,
  totalMinor: 1000,
};

type CheckoutPage = {
  quoteSequence: number;
  loadSequence: number;
  storeSearchSequence: number;
  loadedSession: string;
  orderAttemptSession: string;
  attemptedContext: unknown;
  reloadOnShow: boolean;
  wasHidden: boolean;
  pageClosed: boolean;
  navigating: boolean;
  invalidStoreContext: boolean;
  data: {
    storeId: string;
    requestedStoreId: string;
    method: string;
    addressId: string;
    clientRequestId: string;
    quote: typeof priced | null;
    creating: boolean;
    quoting: boolean;
    orderAttempted: boolean;
    createdOrderId: string;
    errorMessage: string;
    addresses: unknown[];
    stores: unknown[];
    storeSearchText: string;
    storeSearchResults: Array<{ id: string; name: string }>;
    storeSearching: boolean;
    storeSearchError: string;
    storeSearchHint: string;
  };
  setData(changes: Record<string, unknown>): void;
  onLoad(query: Record<string, string | undefined>): void;
  load(): Promise<void>;
  onHide(): void;
  onShow(): void;
  onUnload(): void;
  create(): Promise<void>;
  preview(): Promise<void>;
  onStoreSearchInput(event: { detail: { value?: string } }): void;
  searchStoreChoices(): Promise<void>;
  selectStoreSearchResult(event: WechatMiniprogram.TouchEvent): void;
  goToAddress(): void;
};

let definition: CheckoutPage;
beforeAll(async () => {
  vi.stubGlobal('Page', (options: CheckoutPage) => {
    definition = options;
  });
  vi.stubGlobal('wx', { redirectTo, navigateTo, switchTab });
  await import('./checkout');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  token.mockReturnValue('account-a');
  addresses.mockResolvedValue({ addresses: [] });
  stores.mockResolvedValue([{ id: 'store-a', name: '东门' }] as never);
  storeDetail.mockRejectedValue(new Error('store not found'));
  quote.mockResolvedValue(priced as never);
  create.mockResolvedValue({ orderId: 'order-a' });
});

function page(): CheckoutPage {
  return {
    ...definition,
    quoteSequence: 0,
    loadSequence: 0,
    storeSearchSequence: 0,
    loadedSession: 'account-a',
    orderAttemptSession: '',
    attemptedContext: null,
    reloadOnShow: false,
    wasHidden: false,
    pageClosed: false,
    navigating: false,
    invalidStoreContext: false,
    data: {
      ...definition.data,
      storeId: 'store-a',
      method: 'PICKUP',
      addressId: '',
      clientRequestId: 'original-request-key',
      quote: priced,
      creating: false,
      quoting: false,
      orderAttempted: false,
      createdOrderId: '',
      errorMessage: '',
      addresses: [],
      stores: [{ id: 'store-a', name: '东门' }],
    },
    setData(changes) {
      Object.assign(this.data, changes);
    },
  };
}

function pending<T>() {
  let resolve!: (result: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((accept, refuse) => {
    resolve = accept;
    reject = refuse;
  });
  return { promise, resolve, reject };
}

describe('Checkout order submission lifecycle and account isolation', () => {
  it('searches beyond the initial store list without changing the quote until explicit selection', async () => {
    const otherStore = '22222222-2222-4222-8222-222222222222';
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));

    stores.mockResolvedValueOnce([{ id: otherStore, name: '其他城市门店', city: '成都' }] as never);
    current.onStoreSearchInput({ detail: { value: '其他城市' } });
    await current.searchStoreChoices();
    expect(stores).toHaveBeenLastCalledWith({ q: '其他城市', limit: 50 });
    expect(current.data.storeSearchResults).toHaveLength(1);
    expect(current.data.storeSearchHint).toContain('1 家');
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledTimes(1);

    quote.mockResolvedValueOnce({
      ...priced,
      store: { id: otherStore, name: '其他城市门店' },
      subtotalMinor: 2100,
      totalMinor: 2100,
    } as never);
    current.selectStoreSearchResult({ currentTarget: { dataset: { id: otherStore } } } as never);
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe(otherStore));
    expect(current.data.storeId).toBe(otherStore);
    expect(current.data.requestedStoreId).toBe(otherStore);
    expect(current.data.storeSearchResults).toEqual([]);
    expect(current.data.storeSearchHint).toBe('');
    expect(quote).toHaveBeenLastCalledWith('PICKUP', otherStore, undefined);
  });

  it('shows a real empty state for a valid store-name search without changing the quote', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    stores.mockResolvedValueOnce([]);
    current.onStoreSearchInput({ detail: { value: '找不到的门店' } });
    await current.searchStoreChoices();
    expect(current.data.storeSearchResults).toEqual([]);
    expect(current.data.storeSearchHint).toContain('没有找到');
    expect(current.data.storeSearchError).toBe('');
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it('asks for a narrower store name when results reach the first-page limit', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    stores.mockResolvedValueOnce(
      Array.from({ length: 50 }, (_, index) => ({
        id: `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
        name: `测试门店${index + 1}`,
      })) as never,
    );
    current.onStoreSearchInput({ detail: { value: '测试门店' } });
    await current.searchStoreChoices();
    expect(current.data.storeSearchResults).toHaveLength(50);
    expect(current.data.storeSearchHint).toContain('前 50 家');
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledOnce();
  });

  it('shows an error on a failed store search and lets a clean retry replace it', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    stores.mockRejectedValueOnce(new Error('offline'));
    current.onStoreSearchInput({ detail: { value: '南门店' } });
    await current.searchStoreChoices();
    expect(current.data.storeSearchError).toContain('重试');
    expect(current.data.storeSearchHint).toBe('');
    stores.mockResolvedValueOnce([
      { id: '22222222-2222-4222-8222-222222222222', name: '南门店' },
    ] as never);
    await current.searchStoreChoices();
    expect(current.data.storeSearchError).toBe('');
    expect(current.data.storeSearchHint).toContain('1 家');
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledOnce();
  });

  it('does not replace a newer store-search hint with a stale network error', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    const stale = pending<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(stale.promise);
    current.onStoreSearchInput({ detail: { value: '旧门店' } });
    const firstSearch = current.searchStoreChoices();
    current.onStoreSearchInput({ detail: { value: '新门店' } });
    stores.mockResolvedValueOnce([]);
    await current.searchStoreChoices();
    stale.reject(new Error('late network error'));
    await firstSearch;
    expect(current.data.storeSearchError).toBe('');
    expect(current.data.storeSearchHint).toContain('没有找到');
    expect(current.data.storeId).toBe('store-a');
  });

  it('discards stale store-search replies after the input changes', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    const old = pending<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(old.promise);
    current.onStoreSearchInput({ detail: { value: '东门' } });
    const first = current.searchStoreChoices();
    current.onStoreSearchInput({ detail: { value: '南门' } });
    stores.mockResolvedValueOnce([
      { id: '22222222-2222-4222-8222-222222222222', name: '南门' },
    ] as never);
    await current.searchStoreChoices();
    old.resolve([{ id: '33333333-3333-4333-8333-333333333333', name: '东门' }] as never);
    await first;
    expect(current.data.storeSearchResults).toMatchObject([{ name: '南门' }]);
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledTimes(1);
  });

  it('never displays a store search reply from an old consumer session', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    const delayed = pending<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(delayed.promise);
    current.onStoreSearchInput({ detail: { value: '另外门店' } });
    const searching = current.searchStoreChoices();
    token.mockReturnValue('account-b');
    delayed.resolve([{ id: '22222222-2222-4222-8222-222222222222', name: '另外门店' }] as never);
    await searching;
    expect(current.data.storeSearchResults).toEqual([]);
    expect(current.data.storeId).toBe('store-a');
    expect(quote).toHaveBeenCalledTimes(1);
  });

  it('invalidates an outstanding store search before submitting the frozen order', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    const delayed = pending<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(delayed.promise);
    current.onStoreSearchInput({ detail: { value: '别的门店' } });
    const searching = current.searchStoreChoices();
    await current.create();
    delayed.resolve([{ id: '22222222-2222-4222-8222-222222222222', name: '别的门店' }] as never);
    await searching;
    expect(current.data.storeSearchResults).toEqual([]);
    expect(current.data.storeId).toBe('store-a');
    expect(current.data.orderAttempted).toBe(true);
    expect(create).toHaveBeenCalledOnce();
  });

  it('rejects malformed store search data and freezes searches after an order attempt', async () => {
    const current = page();
    current.onLoad({});
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe('store-a'));
    stores.mockResolvedValueOnce([{ id: 'not-a-uuid', name: '错误结果' }] as never);
    current.onStoreSearchInput({ detail: { value: '错误结果' } });
    await current.searchStoreChoices();
    expect(current.data.storeSearchError).toContain('失败');
    expect(current.data.storeSearchResults).toEqual([]);
    current.data.orderAttempted = true;
    current.onStoreSearchInput({ detail: { value: '其他门店' } });
    await current.searchStoreChoices();
    expect(stores).toHaveBeenCalledTimes(2);
  });

  it('keeps a linked store selected instead of silently switching checkout to the first store', async () => {
    const storeId = '22222222-2222-4222-8222-222222222222';
    stores.mockResolvedValueOnce([
      { id: '11111111-1111-4111-8111-111111111111', name: '南门' },
      { id: storeId, name: '东门' },
    ] as never);
    quote.mockResolvedValueOnce({ ...priced, store: { id: storeId, name: '东门' } } as never);
    const current = page();
    current.onLoad({ storeId });
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe(storeId));
    expect(current.data.storeId).toBe(storeId);
    expect(current.data.requestedStoreId).toBe(storeId);
    expect(quote).toHaveBeenCalledWith('PICKUP', storeId, undefined);
    expect(create).not.toHaveBeenCalled();
  });

  it('fails closed when a linked store is absent, without selecting the first available store', async () => {
    const current = page();
    const missingStoreId = '22222222-2222-4222-8222-222222222222';
    current.onLoad({ storeId: missingStoreId });
    await vi.waitFor(() => expect(current.data.errorMessage).toContain('没有可用'));
    expect(current.data.storeId).toBe('');
    expect(current.data.quote).toBeNull();
    expect(quote).not.toHaveBeenCalled();
    expect(storeDetail).toHaveBeenCalledExactlyOnceWith(missingStoreId);
    await current.create();
    expect(create).not.toHaveBeenCalled();
  });

  it('resolves the original store outside the first 50 results without changing the quote store', async () => {
    const linkedId = '22222222-2222-4222-8222-222222222222';
    stores.mockResolvedValueOnce([{ id: 'store-a', name: '第一页门店' }] as never);
    storeDetail.mockResolvedValueOnce({ id: linkedId, name: '原始门店' } as never);
    quote.mockResolvedValueOnce({ ...priced, store: { id: linkedId, name: '原始门店' } } as never);
    const current = page();
    current.onLoad({ storeId: linkedId });
    await vi.waitFor(() => expect(current.data.quote?.store.id).toBe(linkedId));
    expect(storeDetail).toHaveBeenCalledExactlyOnceWith(linkedId);
    expect(current.data.storeId).toBe(linkedId);
    expect(quote).toHaveBeenCalledWith('PICKUP', linkedId, undefined);
  });

  it('rejects an exact-store lookup that returns another store and never quotes the first row', async () => {
    const linkedId = '22222222-2222-4222-8222-222222222222';
    storeDetail.mockResolvedValueOnce({ id: 'store-a', name: '错误门店' } as never);
    const current = page();
    current.onLoad({ storeId: linkedId });
    await vi.waitFor(() => expect(current.data.errorMessage).toContain('没有可用'));
    expect(current.data.storeId).toBe('');
    expect(current.data.quote).toBeNull();
    expect(quote).not.toHaveBeenCalled();
  });

  it('discards a late exact-store response after the account changes', async () => {
    const linkedId = '22222222-2222-4222-8222-222222222222';
    const delayed = pending<Awaited<ReturnType<typeof getStore>>>();
    storeDetail.mockReturnValueOnce(delayed.promise);
    addresses.mockResolvedValueOnce({ addresses: [{ id: 'old-account-private' }] } as never);
    const current = page();
    current.onLoad({ storeId: linkedId });
    await vi.waitFor(() => expect(storeDetail).toHaveBeenCalledOnce());
    token.mockReturnValue('account-b');
    delayed.resolve({ id: linkedId, name: '原始门店' } as never);
    await vi.waitFor(() => expect(current.data.errorMessage).toContain('登录状态已变化'));
    expect(current.data.addresses).toEqual([]);
    expect(current.data.quote).toBeNull();
    expect(quote).not.toHaveBeenCalled();
  });

  it('does not read or create a checkout for malformed linked store parameters', async () => {
    const current = page();
    current.onLoad({ storeId: 'malformed' });
    await current.load();
    expect(current.data.errorMessage).toContain('门店参数无效');
    expect(stores).not.toHaveBeenCalled();
    expect(quote).not.toHaveBeenCalled();
    await current.create();
    expect(create).not.toHaveBeenCalled();
  });

  it('does not issue a second order POST once the first has succeeded', async () => {
    const current = page();
    await current.create();
    await current.create();
    expect(create).toHaveBeenCalledOnce();
    expect(current.data.createdOrderId).toBe('order-a');
    expect(redirectTo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: '/pages/order-detail/order-detail?id=order-a' }),
    );
  });

  it('does not redirect from a hidden page; resumes the same accepted order after return', async () => {
    const deferred = pending<Awaited<ReturnType<typeof createFulfillmentOrder>>>();
    create.mockImplementationOnce(() => deferred.promise);
    const current = page();
    const submitted = current.create();
    current.onHide();
    deferred.resolve({ orderId: 'order-a' });
    await submitted;
    expect(redirectTo).not.toHaveBeenCalled();
    expect(current.data.createdOrderId).toBe('order-a');
    current.onShow();
    expect(redirectTo).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: '/pages/order-detail/order-detail?id=order-a' }),
    );
    expect(create).toHaveBeenCalledOnce();
  });

  it('never opens an old account order after the consumer token changes mid-request', async () => {
    const deferred = pending<Awaited<ReturnType<typeof createFulfillmentOrder>>>();
    create.mockImplementationOnce(() => deferred.promise);
    const current = page();
    const submitted = current.create();
    token.mockReturnValue('account-b');
    deferred.resolve({ orderId: 'order-a' });
    await submitted;
    expect(redirectTo).not.toHaveBeenCalled();
    expect(current.data.createdOrderId).toBe('');
    expect(current.data.quote).toBeNull();
    expect(current.data.errorMessage).toContain('登录状态已变化');
  });

  it('drops an accepted result after disposal without redirect or a new POST', async () => {
    const deferred = pending<Awaited<ReturnType<typeof createFulfillmentOrder>>>();
    create.mockImplementationOnce(() => deferred.promise);
    const current = page();
    const submitted = current.create();
    current.onUnload();
    deferred.resolve({ orderId: 'order-a' });
    await submitted;
    expect(redirectTo).not.toHaveBeenCalled();
    expect(current.data.createdOrderId).toBe('');
    expect(create).toHaveBeenCalledOnce();
    current.onShow();
    expect(addresses).not.toHaveBeenCalled();
  });

  it('keeps the original order attempt frozen after a hidden network error', async () => {
    const deferred = pending<Awaited<ReturnType<typeof createFulfillmentOrder>>>();
    create.mockImplementationOnce(() => deferred.promise);
    const current = page();
    const submitted = current.create();
    current.onHide();
    deferred.reject(new Error('network timeout'));
    await submitted;
    current.onShow();
    await vi.waitFor(() => expect(quote).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(current.data.errorMessage).toContain('原请求'));
    expect(current.data.orderAttempted).toBe(true);
    expect(current.data.clientRequestId).toBe('original-request-key');
    expect(current.data.storeId).toBe('store-a');
    expect(create).toHaveBeenCalledOnce();
  });

  it('does not publish a pending quote after hiding the checkout', async () => {
    const deferred = pending<Awaited<ReturnType<typeof quoteFulfillment>>>();
    quote.mockImplementationOnce(() => deferred.promise);
    const current = page();
    const preview = current.preview();
    current.onHide();
    deferred.resolve(priced as never);
    await preview;
    expect(current.data.quote).toBeNull();
    expect(current.data.quoting).toBe(false);
    expect(current.data.addresses).toEqual([]);
  });

  it('opens address management from delivery checkout and re-quotes after returning', async () => {
    const current = page();
    current.data.method = 'DELIVERY';
    current.data.quote = null;
    current.data.errorMessage = '请先添加配送地址，或改为到店自提。';

    current.goToAddress();
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({ url: '/pages/address/address' });
    current.onHide();
    addresses.mockResolvedValueOnce({ addresses: [{ id: 'address-a', isDefault: true }] } as never);
    quote.mockResolvedValueOnce({
      ...priced,
      method: 'DELIVERY',
      deliveryFeeMinor: 200,
      totalMinor: 1200,
    } as never);

    current.onShow();
    await vi.waitFor(() =>
      expect(quote).toHaveBeenCalledExactlyOnceWith('DELIVERY', 'store-a', 'address-a'),
    );
    await vi.waitFor(() => expect(current.data.quote?.method).toBe('DELIVERY'));
    expect(current.data.addressId).toBe('address-a');
    expect(current.data.clientRequestId).toBe('original-request-key');
    expect(create).not.toHaveBeenCalled();
  });

  it('never opens address management for a changed account or an attempted order', () => {
    const current = page();
    current.data.method = 'DELIVERY';
    token.mockReturnValue('account-b');
    current.goToAddress();
    expect(navigateTo).not.toHaveBeenCalled();
    expect(current.data.quote).toBeNull();
    expect(current.data.errorMessage).toContain('登录状态已变化');

    token.mockReturnValue('account-a');
    current.data.orderAttempted = true;
    current.goToAddress();
    expect(navigateTo).not.toHaveBeenCalled();
  });
});
