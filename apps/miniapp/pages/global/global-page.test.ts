import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { listRegions, listStores } from '../../services/stores';

vi.mock('../../services/stores', () => ({ listRegions: vi.fn(), listStores: vi.fn() }));

const regions = vi.mocked(listRegions);
const stores = vi.mocked(listStores);
const firstStore = {
  id: '11111111-1111-4111-8111-111111111111',
  name: '旧门店',
  latitude: 30.6,
  longitude: 104.1,
};
const secondStore = {
  id: '22222222-2222-4222-8222-222222222222',
  name: '新门店',
  latitude: 30.7,
  longitude: 104.2,
};

type GlobalPage = {
  requestSequence: number;
  locationSequence: number;
  wasHidden: boolean;
  pageClosed: boolean;
  data: {
    query: string;
    regions: unknown[];
    stores: Array<{ id: string; name: string }>;
    loading: boolean;
    storeStatus: string;
    errorMessage: string;
    nearbyMode: boolean;
    locationPending: boolean;
  };
  setData(changes: Record<string, unknown>): void;
  onHide(): void;
  onShow(): void;
  onUnload(): void;
  loadInitialData(): Promise<void>;
  refreshStores(): Promise<void>;
  onQueryInput(event: { detail: { value?: string } }): void;
  useNearby(): Promise<void>;
  disableNearby(): Promise<void>;
  openStore(event: WechatMiniprogram.TouchEvent): void;
};

let definition: GlobalPage;
beforeAll(async () => {
  vi.stubGlobal('Page', (options: GlobalPage) => {
    definition = options;
  });
  await import('./global');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  vi.resetAllMocks();
  regions.mockResolvedValue([]);
  stores.mockResolvedValue([firstStore] as never);
});

function page(): GlobalPage {
  return {
    ...definition,
    requestSequence: 0,
    locationSequence: 0,
    wasHidden: false,
    pageClosed: false,
    data: {
      ...definition.data,
      query: '',
      regions: [],
      stores: [],
      loading: false,
      storeStatus: 'loading',
      errorMessage: '',
      nearbyMode: false,
      locationPending: false,
    },
    setData(changes) {
      Object.assign(this.data, changes);
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((ok, fail) => {
    resolve = ok;
    reject = fail;
  });
  return { promise, resolve, reject };
}

describe('Pangzhu Global store search lifecycle and weak-network recovery', () => {
  it('keeps newer search results when a prior initial load finishes late', async () => {
    const slow = deferred<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([secondStore] as never);
    const current = page();
    const initial = current.loadInitialData();
    current.onQueryInput({ detail: { value: '新门店' } });
    await current.refreshStores();
    slow.resolve([firstStore] as never);
    await initial;
    expect(current.data.stores).toMatchObject([{ name: '新门店' }]);
    expect(current.data.storeStatus).toBe('ready');
    expect(current.data.loading).toBe(false);
    expect(stores).toHaveBeenLastCalledWith(expect.objectContaining({ q: '新门店' }));
  });

  it('does not let a stale network failure replace a newer successful search', async () => {
    const slow = deferred<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([secondStore] as never);
    const current = page();
    const first = current.refreshStores();
    current.onQueryInput({ detail: { value: '新门店' } });
    await current.refreshStores();
    slow.reject(new Error('network timeout'));
    await first;
    expect(current.data.stores).toMatchObject([{ name: '新门店' }]);
    expect(current.data.errorMessage).toBe('');
    expect(current.data.storeStatus).toBe('ready');
  });

  it('discards a hidden page response and reloads the visible page on return', async () => {
    const slow = deferred<Awaited<ReturnType<typeof listStores>>>();
    stores.mockReturnValueOnce(slow.promise).mockResolvedValueOnce([secondStore] as never);
    const current = page();
    const initial = current.loadInitialData();
    current.onHide();
    expect(current.data.stores).toEqual([]);
    current.onShow();
    await vi.waitFor(() => expect(current.data.stores).toMatchObject([{ name: '新门店' }]));
    slow.resolve([firstStore] as never);
    await initial;
    expect(current.data.stores).toMatchObject([{ name: '新门店' }]);
    current.onUnload();
    expect(current.data.stores).toEqual([]);
  });

  it('cancels a pending nearby permission callback when the user exits nearby', async () => {
    let allowLocation!: (location: { latitude: number; longitude: number }) => void;
    vi.stubGlobal('wx', {
      getLocation: (options: { success: typeof allowLocation }) => {
        allowLocation = options.success;
      },
    });
    const current = page();
    const pending = current.useNearby();
    expect(current.data.locationPending).toBe(true);
    await current.disableNearby();
    allowLocation({ latitude: 30.6, longitude: 104.1 });
    await pending;
    expect(current.data.nearbyMode).toBe(false);
    expect(current.data.locationPending).toBe(false);
    expect(stores).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ latitude: undefined }),
    );
  });

  it('blocks opening invented or old rows while loading, hidden or offline', async () => {
    const navigateTo = vi.fn();
    vi.stubGlobal('wx', { navigateTo });
    const current = page();
    await current.loadInitialData();
    const tap = (id: string) => current.openStore({ currentTarget: { dataset: { id } } } as never);
    tap(secondStore.id);
    expect(navigateTo).not.toHaveBeenCalled();
    tap(firstStore.id);
    expect(navigateTo).toHaveBeenCalledExactlyOnceWith({
      url: `/pages/store-detail/store-detail?id=${firstStore.id}`,
    });
    current.onHide();
    tap(firstStore.id);
    expect(navigateTo).toHaveBeenCalledTimes(1);
  });
});
