import type { PublicRegion, PublicStore } from '@xiaohai/contracts/stores';
import { listRegions, listStores } from '../../services/stores';
import { storeCountLabel } from './global-state';

type StoreMarker = {
  id: number;
  latitude: number;
  longitude: number;
  title: string;
  width: number;
  height: number;
};

type InputEvent = { detail: { value?: string } };
type PickerEvent = { detail: { value?: string | number } };

Page({
  requestSequence: 0,
  locationSequence: 0,
  wasHidden: false,
  pageClosed: false,
  data: {
    loading: false,
    storeStatus: 'loading',
    storeCountLabel: '加载中',
    errorMessage: '',
    query: '',
    regions: [] as PublicRegion[],
    regionNames: ['全部区域'],
    selectedRegionIndex: 0,
    stores: [] as PublicStore[],
    nearbyMode: false,
    locationPending: false,
    latitude: null as number | null,
    longitude: null as number | null,
    mapLatitude: 30.657,
    mapLongitude: 104.066,
    markers: [] as StoreMarker[],
  },

  async onLoad() {
    await this.loadInitialData();
  },

  onHide() {
    this.wasHidden = true;
    this.requestSequence++;
    this.locationSequence++;
    this.setData({
      loading: false,
      locationPending: false,
      stores: [],
      markers: [],
      storeStatus: 'loading',
      storeCountLabel: storeCountLabel('loading', 0),
    });
  },

  onShow() {
    if (this.pageClosed || !this.wasHidden) return;
    this.wasHidden = false;
    if (this.data.regions.length) void this.refreshStores();
    else void this.loadInitialData();
  },

  onUnload() {
    this.pageClosed = true;
    this.wasHidden = true;
    this.requestSequence++;
    this.locationSequence++;
    this.setData({ loading: false, locationPending: false, stores: [], markers: [] });
  },

  async loadInitialData() {
    if (this.wasHidden || this.pageClosed) return;
    const sequence = ++this.requestSequence;
    this.setData({
      loading: true,
      storeStatus: 'loading',
      storeCountLabel: storeCountLabel('loading', 0),
      errorMessage: '',
    });
    try {
      const [regions, stores] = await Promise.all([listRegions(), listStores()]);
      if (sequence !== this.requestSequence || this.wasHidden || this.pageClosed) return;
      this.applyStores(stores);
      this.setData({
        regions,
        regionNames: ['全部区域', ...regions.map((region) => region.name)],
      });
    } catch {
      if (sequence !== this.requestSequence || this.wasHidden || this.pageClosed) return;
      this.setData({
        stores: [],
        markers: [],
        storeStatus: 'error',
        storeCountLabel: storeCountLabel('error', 0),
        errorMessage: '门店信息加载失败，请稍后重试。',
      });
    } finally {
      if (sequence === this.requestSequence && !this.wasHidden && !this.pageClosed)
        this.setData({ loading: false });
    }
  },

  onQueryInput(event: InputEvent) {
    this.setData({ query: String(event.detail.value ?? '') });
  },

  async submitSearch() {
    await this.refreshStores();
  },

  async clearSearch() {
    this.setData({ query: '' });
    await this.refreshStores();
  },

  async onRegionChange(event: PickerEvent) {
    this.setData({ selectedRegionIndex: Number(event.detail.value ?? 0) });
    await this.refreshStores();
  },

  async useNearby() {
    if (this.wasHidden || this.pageClosed || this.data.locationPending) return;
    const locationSequence = ++this.locationSequence;
    let searchStarted = false;
    this.setData({ loading: true, locationPending: true, errorMessage: '' });
    try {
      const location = await new Promise<WechatMiniprogram.GetLocationSuccessCallbackResult>(
        (resolve, reject) =>
          wx.getLocation({
            type: 'gcj02',
            success: resolve,
            fail: reject,
          }),
      );
      if (locationSequence !== this.locationSequence || this.wasHidden || this.pageClosed) return;
      this.setData({
        nearbyMode: true,
        locationPending: false,
        latitude: location.latitude,
        longitude: location.longitude,
      });
      searchStarted = true;
      await this.refreshStores();
    } catch {
      if (locationSequence !== this.locationSequence || this.wasHidden || this.pageClosed) return;
      this.setData({ locationPending: false, errorMessage: '无法获取位置，请检查微信定位权限。' });
    } finally {
      if (
        !searchStarted &&
        locationSequence === this.locationSequence &&
        !this.wasHidden &&
        !this.pageClosed
      )
        this.setData({ loading: false });
    }
  },

  async disableNearby() {
    if (this.wasHidden || this.pageClosed) return;
    this.locationSequence++;
    this.setData({ nearbyMode: false, locationPending: false, latitude: null, longitude: null });
    await this.refreshStores();
  },

  async refreshStores() {
    if (this.wasHidden || this.pageClosed) return;
    const sequence = ++this.requestSequence;
    // An explicit new search supersedes a pending location permission callback.
    this.locationSequence++;
    this.setData({
      loading: true,
      locationPending: false,
      storeStatus: 'loading',
      storeCountLabel: storeCountLabel('loading', 0),
      errorMessage: '',
    });
    try {
      const selectedRegion =
        this.data.selectedRegionIndex > 0
          ? this.data.regions[this.data.selectedRegionIndex - 1]
          : undefined;
      const stores = await listStores({
        q: this.data.query || undefined,
        regionId: selectedRegion?.id,
        latitude: this.data.nearbyMode ? (this.data.latitude ?? undefined) : undefined,
        longitude: this.data.nearbyMode ? (this.data.longitude ?? undefined) : undefined,
        radiusKm: this.data.nearbyMode ? 50 : undefined,
      });
      if (sequence !== this.requestSequence || this.wasHidden || this.pageClosed) return;
      this.applyStores(stores);
    } catch {
      if (sequence !== this.requestSequence || this.wasHidden || this.pageClosed) return;
      this.setData({
        stores: [],
        markers: [],
        storeStatus: 'error',
        storeCountLabel: storeCountLabel('error', 0),
        errorMessage: '门店搜索失败，请稍后重试。',
      });
    } finally {
      if (sequence === this.requestSequence && !this.wasHidden && !this.pageClosed)
        this.setData({ loading: false });
    }
  },

  applyStores(stores: PublicStore[]) {
    const first = stores[0];
    this.setData({
      stores,
      storeStatus: 'ready',
      storeCountLabel: storeCountLabel('ready', stores.length),
      mapLatitude: first?.latitude ?? this.data.latitude ?? 30.657,
      mapLongitude: first?.longitude ?? this.data.longitude ?? 104.066,
      markers: stores.map((store, index) => ({
        id: index + 1,
        latitude: store.latitude,
        longitude: store.longitude,
        title: store.name,
        width: 28,
        height: 28,
      })),
    });
  },

  scrollToStores() {
    void wx.pageScrollTo({ selector: '#store-list', duration: 300 });
  },

  scrollToMap() {
    void wx.pageScrollTo({ selector: '#store-map', duration: 300 });
  },

  openRentals() {
    void wx.navigateTo({ url: '/pages/rentals/rentals' });
  },

  openBookSearch() {
    void wx.navigateTo({ url: '/pages/book-search/book-search' });
  },

  openFranchise() {
    void wx.navigateTo({ url: '/pages/franchise-apply/franchise-apply' });
  },

  openStore(event: WechatMiniprogram.TouchEvent) {
    const id = String(event.currentTarget.dataset.id ?? '');
    if (
      !this.wasHidden &&
      !this.pageClosed &&
      !this.data.loading &&
      this.data.storeStatus === 'ready' &&
      this.data.stores.some((store) => store.id === id)
    )
      void wx.navigateTo({ url: `/pages/store-detail/store-detail?id=${encodeURIComponent(id)}` });
  },
});
