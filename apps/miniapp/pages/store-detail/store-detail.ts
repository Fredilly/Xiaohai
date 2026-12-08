import type { PublicInventoryItem, PublicStoreProductItem } from '@xiaohai/contracts/inventory';
import type { PublicStore } from '@xiaohai/contracts/stores';
import { searchInventory, searchStoreProducts } from '../../services/inventory';
import { getStore } from '../../services/stores';
import { detailAccessMessage } from '../../utils/detail-read-error';
import { isPublicTransactionEnabled } from '../../config';

type StoreBookView = {
  key: string;
  productId: string;
  rentalQuery: string;
  title: string;
  author: string;
  isbn: string;
  available: number;
  sellAvailable: boolean;
  rentAvailable: boolean;
  priceText: string;
};

function presentStoreBooks(items: PublicInventoryItem[], storeId: string): StoreBookView[] {
  if (items.some((item) => item.store.id !== storeId)) {
    throw new Error('STORE_INVENTORY_CONTEXT_MISMATCH');
  }
  return items
    .filter((item) => Number.isSafeInteger(item.stock.available) && item.stock.available > 0)
    .map((item) => ({
      key: item.sku.id,
      productId: item.product.id,
      rentalQuery: item.book.isbn || item.book.title,
      title: item.book.title,
      author: item.book.author ?? '作者不详',
      isbn: item.book.isbn ?? '',
      available: item.stock.available,
      sellAvailable: item.sellAvailable,
      rentAvailable: item.rentAvailable,
      priceText: `¥${(item.sku.priceMinor / 100).toFixed(2)}`,
    }));
}

type StoreMerchandiseView = {
  key: string;
  productId: string;
  name: string;
  skuName: string;
  available: number;
  priceText: string;
  sellAvailable: boolean;
};

function presentStoreMerchandise(
  items: PublicStoreProductItem[],
  storeId: string,
): StoreMerchandiseView[] {
  if (items.some((item) => item.storeId !== storeId)) {
    throw new Error('STORE_MERCHANDISE_CONTEXT_MISMATCH');
  }
  return items
    .filter(
      (item) =>
        Number.isSafeInteger(item.stock.available) &&
        item.stock.available > 0 &&
        Number.isSafeInteger(item.sku.priceMinor) &&
        item.sku.priceMinor >= 0,
    )
    .map((item) => ({
      key: item.sku.id,
      productId: item.product.id,
      name: item.product.name,
      skuName: item.sku.name,
      available: item.stock.available,
      priceText: `¥${(item.sku.priceMinor / 100).toFixed(2)}`,
      sellAvailable: item.sellAvailable,
    }));
}

Page({
  readSequence: 0,
  inventorySequence: 0,
  merchandiseSequence: 0,
  wasHidden: false,
  pageClosed: false,
  data: {
    transactionsEnabled: isPublicTransactionEnabled(),
    id: '',
    store: null as PublicStore | null,
    loading: true,
    error: false,
    accessMessage: '',
    inventoryQuery: '',
    inventoryLoading: false,
    inventoryError: false,
    inventoryItems: [] as StoreBookView[],
    merchandiseLoading: false,
    merchandiseError: false,
    merchandiseItems: [] as StoreMerchandiseView[],
    markers: [] as Array<{
      id: number;
      latitude: number;
      longitude: number;
      title: string;
      width: number;
      height: number;
    }>,
  },

  onLoad(query: Record<string, string | undefined>) {
    const id = query.id ?? '';
    this.setData({ id });
    if (id) void this.loadStore(id);
    else this.setData({ loading: false, error: true });
  },

  onHide() {
    this.wasHidden = true;
    this.readSequence++;
    this.inventorySequence++;
    this.merchandiseSequence++;
    this.setData({
      inventoryItems: [],
      inventoryLoading: false,
      merchandiseItems: [],
      merchandiseLoading: false,
    });
  },

  onShow() {
    if (this.pageClosed || !this.wasHidden) return;
    this.wasHidden = false;
    if (this.data.id) void this.loadStore(this.data.id);
  },

  onUnload() {
    this.pageClosed = true;
    this.readSequence++;
    this.inventorySequence++;
    this.merchandiseSequence++;
    this.setData({
      store: null,
      inventoryItems: [],
      inventoryLoading: false,
      merchandiseItems: [],
      merchandiseLoading: false,
    });
  },

  async loadStore(id: string) {
    if (this.wasHidden || this.pageClosed || this.data.id !== id) return;
    const sequence = ++this.readSequence;
    this.inventorySequence++;
    this.merchandiseSequence++;
    this.setData({
      loading: true,
      error: false,
      accessMessage: '',
      inventoryItems: [],
      inventoryLoading: false,
      inventoryError: false,
      merchandiseItems: [],
      merchandiseLoading: false,
      merchandiseError: false,
    });
    try {
      const store = await getStore(id);
      if (
        sequence !== this.readSequence ||
        this.data.id !== id ||
        this.wasHidden ||
        this.pageClosed
      )
        return;
      if (store.id !== id) throw new Error('STORE_CONTEXT_MISMATCH');
      this.setData({
        store,
        loading: false,
        error: false,
        markers: [
          {
            id: 1,
            latitude: store.latitude,
            longitude: store.longitude,
            title: store.name,
            width: 30,
            height: 30,
          },
        ],
      });
      void wx.setNavigationBarTitle({ title: store.name });
      void this.loadInventory(id);
      void this.loadMerchandise(id);
    } catch (error) {
      if (
        sequence !== this.readSequence ||
        this.data.id !== id ||
        this.wasHidden ||
        this.pageClosed
      )
        return;
      this.setData({
        loading: false,
        error: true,
        accessMessage: detailAccessMessage(error),
        store: null,
        markers: [],
      });
    }
  },

  onInventoryQueryInput(event: { detail: { value?: string } }) {
    if (this.wasHidden || this.pageClosed) return;
    this.setData({ inventoryQuery: String(event.detail.value ?? '').slice(0, 120) });
  },

  searchStoreBooks() {
    if (!this.data.loading && this.data.store?.id === this.data.id) {
      void this.loadInventory(this.data.id);
      void this.loadMerchandise(this.data.id);
    }
  },

  async loadMerchandise(id: string) {
    if (this.wasHidden || this.pageClosed || this.data.store?.id !== id || this.data.id !== id)
      return;
    const sequence = ++this.merchandiseSequence;
    const query = this.data.inventoryQuery.trim();
    this.setData({ merchandiseLoading: true, merchandiseError: false, merchandiseItems: [] });
    try {
      const items = await searchStoreProducts({ storeId: id, q: query || undefined, limit: 30 });
      if (
        sequence !== this.merchandiseSequence ||
        this.wasHidden ||
        this.pageClosed ||
        this.data.id !== id
      )
        return;
      this.setData({ merchandiseItems: presentStoreMerchandise(items, id) });
    } catch {
      if (
        sequence !== this.merchandiseSequence ||
        this.wasHidden ||
        this.pageClosed ||
        this.data.id !== id
      )
        return;
      this.setData({ merchandiseItems: [], merchandiseError: true });
    } finally {
      if (
        sequence === this.merchandiseSequence &&
        !this.wasHidden &&
        !this.pageClosed &&
        this.data.id === id
      )
        this.setData({ merchandiseLoading: false });
    }
  },

  openMerchandiseProduct(event: WechatMiniprogram.TouchEvent) {
    const skuId = String(event.currentTarget.dataset.id ?? '');
    const item = this.data.merchandiseItems.find((row) => row.key === skuId);
    if (
      !item ||
      this.wasHidden ||
      this.pageClosed ||
      this.data.merchandiseLoading ||
      this.data.store?.id !== this.data.id
    )
      return;
    void wx.navigateTo({
      url: `/pages/product/product?id=${encodeURIComponent(item.productId)}&storeId=${encodeURIComponent(this.data.id)}&skuId=${encodeURIComponent(skuId)}`,
    });
  },

  async loadInventory(id: string) {
    if (this.wasHidden || this.pageClosed || this.data.store?.id !== id || this.data.id !== id)
      return;
    const sequence = ++this.inventorySequence;
    const query = this.data.inventoryQuery.trim();
    this.setData({ inventoryLoading: true, inventoryError: false, inventoryItems: [] });
    try {
      const items = await searchInventory({ storeId: id, q: query || undefined, limit: 30 });
      if (
        sequence !== this.inventorySequence ||
        this.wasHidden ||
        this.pageClosed ||
        this.data.id !== id
      )
        return;
      this.setData({ inventoryItems: presentStoreBooks(items, id) });
    } catch {
      if (
        sequence !== this.inventorySequence ||
        this.wasHidden ||
        this.pageClosed ||
        this.data.id !== id
      )
        return;
      this.setData({ inventoryItems: [], inventoryError: true });
    } finally {
      if (
        sequence === this.inventorySequence &&
        !this.wasHidden &&
        !this.pageClosed &&
        this.data.id === id
      )
        this.setData({ inventoryLoading: false });
    }
  },

  openInventoryProduct(event: WechatMiniprogram.TouchEvent) {
    const skuId = String(event.currentTarget.dataset.id ?? '');
    const item = this.data.inventoryItems.find((row) => row.key === skuId && row.sellAvailable);
    if (
      !item ||
      this.wasHidden ||
      this.pageClosed ||
      this.data.inventoryLoading ||
      this.data.store?.id !== this.data.id
    )
      return;
    void wx.navigateTo({
      url: `/pages/product/product?id=${encodeURIComponent(item.productId)}&storeId=${encodeURIComponent(this.data.id)}&skuId=${encodeURIComponent(skuId)}`,
    });
  },

  openInventoryRental(event: WechatMiniprogram.TouchEvent) {
    if (!isPublicTransactionEnabled()) return;
    const skuId = String(event.currentTarget.dataset.id ?? '');
    const item = this.data.inventoryItems.find((row) => row.key === skuId && row.rentAvailable);
    if (
      !item ||
      !this.data.store ||
      this.data.store.id !== this.data.id ||
      this.wasHidden ||
      this.pageClosed ||
      this.data.inventoryLoading
    )
      return;
    const query = item.rentalQuery.trim().slice(0, 120);
    if (!query) return;
    void wx.navigateTo({
      url: `/pages/book-search/book-search?q=${encodeURIComponent(query)}&storeId=${encodeURIComponent(this.data.id)}&rentOnly=1`,
    });
  },

  retry() {
    if (this.data.id && !this.data.loading && !this.data.accessMessage)
      void this.loadStore(this.data.id);
  },

  navigate() {
    const store = this.data.store;
    if (!store) return;
    void wx.openLocation({
      latitude: store.latitude,
      longitude: store.longitude,
      name: store.name,
      address: store.addressLine,
      scale: 16,
    });
  },

  callStore() {
    const phone = this.data.store?.phone;
    if (phone) void wx.makePhoneCall({ phoneNumber: phone });
  },
});
