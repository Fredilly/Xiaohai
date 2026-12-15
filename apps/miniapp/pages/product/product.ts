import { addCartItem, getProduct, type Product } from '../../services/commerce';
import { consumerToken } from '../../services/consumer-session';
import { InventoryApiError, searchInventory, searchStoreProducts } from '../../services/inventory';
import { detailAccessMessage } from '../../utils/detail-read-error';
import { isPublicTransactionEnabled } from '../../config';
import {
  presentCatalogProduct,
  type DisplayProduct as PresentedProduct,
} from '../../utils/catalog-presentation';

type DisplayProduct = PresentedProduct & {
  displayCoverUrl: string;
  gallery: Array<{ key: number; url: string }>;
};

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function detailGallery(product: PresentedProduct): DisplayProduct['gallery'] {
  // The main cover may come from the first gallery image when coverUrl is absent.
  // The presentation layer has already normalized and validated all URLs.
  const seen = new Set<string>(product.displayCoverUrl ? [product.displayCoverUrl] : []);
  const gallery: DisplayProduct['gallery'] = [];
  for (const url of product.galleryUrls) {
    if (seen.has(url)) continue;
    seen.add(url);
    gallery.push({ key: gallery.length, url });
    if (gallery.length === 12) break;
  }
  return gallery;
}

async function readStoreSkuInventory(product: Product, storeId: string, skuId: string) {
  // The legacy inventory/books endpoint intentionally excludes non-book SKUs.
  // Use the separate read-only store merchandise endpoint for these products.
  if (!product.title && !product.author && !product.isbn && !product.publisher) {
    const goods = await searchStoreProducts({ storeId, skuId, limit: 2 });
    return goods.map((item) => ({
      store: { id: item.storeId },
      product: item.product,
      sku: item.sku,
      stock: item.stock,
      sellAvailable: item.sellAvailable,
    }));
  }
  try {
    return await searchInventory({ storeId, skuId, limit: 2 });
  } catch (error) {
    // Old Staging APIs reject the newly introduced `skuId` selector with 400.
    // A bounded SKU-code search is read-only; exact identity and store pricing
    // are still enforced by the caller. Never use a broad unscoped price.
    if (
      !(error instanceof InventoryApiError) ||
      error.statusCode !== 400 ||
      error.apiCode !== 'INVALID_REQUEST'
    )
      throw error;
    const sku = product.skus.find((item) => item.id === skuId);
    const code = sku?.code.trim() ?? '';
    if (!code || code.length > 120) throw error;
    const candidates = await searchInventory({
      storeId,
      q: code,
      limit: 100,
    });
    if (candidates.some((item) => item.store.id !== storeId))
      throw new Error('STORE_INVENTORY_CONTEXT_MISMATCH');
    if (candidates.some((item) => item.sku.id === skuId && item.product.id !== product.id))
      throw new Error('STORE_SKU_CONTEXT_MISMATCH');
    return candidates.filter((item) => item.sku.id === skuId && item.product.id === product.id);
  }
}

Page({
  addInFlight: false,
  readSequence: 0,
  wasHidden: false,
  pageClosed: false,
  invalidStoreContext: false,
  reloadOnShow: false,
  pendingCartReview: false,
  data: {
    transactionsEnabled: isPublicTransactionEnabled(),
    id: '',
    storeId: '',
    sourceSkuId: '',
    storeInventoryMessage: '',
    storeAvailable: null as number | null,
    product: null as DisplayProduct | null,
    loading: true,
    error: false,
    accessMessage: '',
    message: '',
    addingSku: '',
  },
  onLoad(q: Record<string, string | undefined>) {
    const id = q.id ?? '';
    this.setData({ id });
    const storeId = q.storeId?.trim() ?? '';
    const skuId = q.skuId?.trim() ?? '';
    if ((storeId || skuId) && (!uuidPattern.test(storeId) || !uuidPattern.test(skuId))) {
      this.invalidStoreContext = true;
      this.setData({
        loading: false,
        error: true,
        accessMessage: '门店商品参数无效，请返回门店页重试。',
      });
      return;
    }
    this.setData({ storeId, sourceSkuId: skuId });
    if (id) void this.load(id);
    else this.setData({ loading: false, error: true });
  },
  onShow() {
    if (this.pageClosed || this.invalidStoreContext) return;
    this.wasHidden = false;
    if (this.reloadOnShow && this.data.id) {
      this.reloadOnShow = false;
      void this.load(this.data.id);
    }
  },
  onHide() {
    this.wasHidden = true;
    this.reloadOnShow = true;
    if (this.addInFlight) this.pendingCartReview = true;
    this.readSequence++;
    this.setData({ product: null, loading: false, message: '' });
  },
  onUnload() {
    this.pageClosed = true;
    this.wasHidden = true;
    this.readSequence++;
    this.setData({ product: null, message: '' });
  },
  async load(id: string) {
    if (this.wasHidden || this.pageClosed || this.invalidStoreContext) return;
    const sequence = ++this.readSequence;
    this.setData({
      product: null,
      loading: true,
      error: false,
      accessMessage: '',
      message: '',
      storeInventoryMessage: '',
      storeAvailable: null as number | null,
    });
    try {
      let product = await getProduct(id);
      let storeInventoryMessage = '';
      let storeAvailable: number | null = null;
      if (this.data.storeId) {
        const { storeId, sourceSkuId } = this.data;
        const items = await readStoreSkuInventory(product, storeId, sourceSkuId);
        if (
          items.some(
            (item) =>
              item.store.id !== storeId || item.sku.id !== sourceSkuId || item.product.id !== id,
          )
        )
          throw new Error('STORE_INVENTORY_CONTEXT_MISMATCH');
        const listedSku = product.skus.find((sku) => sku.id === sourceSkuId);
        if (items.length > 1 || (items.length && !listedSku))
          throw new Error('STORE_SKU_CONTEXT_MISMATCH');
        const listing = items[0];
        const isNonBook = !product.title && !product.author && !product.isbn && !product.publisher;
        const hasScopedStock =
          Boolean(listedSku) &&
          Number.isSafeInteger(listing?.stock.available) &&
          (listing?.stock.available ?? 0) > 0 &&
          Number.isSafeInteger(listing?.sku.priceMinor) &&
          (listing?.sku.priceMinor ?? -1) >= 0;
        // Display the real store stock and reference price for any in-stock
        // SKU. Online purchase stays a separate gate: availableForSale here is
        // never true merely because stock exists.
        const showSku = hasScopedStock;
        product = {
          ...product,
          skus:
            showSku && listedSku && listing
              ? [
                  {
                    ...listedSku,
                    priceMinor: listing.sku.priceMinor,
                    availableForSale: listedSku.availableForSale && listing.sellAvailable,
                  },
                ]
              : [],
        };
        if (showSku && listing) storeAvailable = listing.stock.available;
        if (!showSku) storeInventoryMessage = '本店暂无公开库存或参考价，请返回门店页重新查询。';
      }
      if (
        sequence !== this.readSequence ||
        this.data.id !== id ||
        this.wasHidden ||
        this.pageClosed
      )
        return;
      if (product.id !== id) throw new Error('PRODUCT_CONTEXT_MISMATCH');
      const presented = presentCatalogProduct(product);
      this.setData({
        product: {
          ...presented,
          gallery: detailGallery(presented),
        },
        storeInventoryMessage,
        storeAvailable,
        loading: false,
        error: false,
        ...(this.pendingCartReview
          ? { message: '上次加入购物车的结果，请先到购物车核对后再试。' }
          : {}),
      });
      this.pendingCartReview = false;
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
        product: null,
      });
    }
  },
  retry() {
    if (
      !this.invalidStoreContext &&
      !this.wasHidden &&
      !this.pageClosed &&
      this.data.id &&
      !this.data.loading &&
      !this.data.accessMessage
    )
      void this.load(this.data.id);
  },
  async add(e: WechatMiniprogram.TouchEvent) {
    if (!isPublicTransactionEnabled() || this.addInFlight || this.wasHidden || this.pageClosed)
      return;
    const skuId = String(e.currentTarget.dataset.sku ?? '');
    if (!this.data.product?.skus.some((sku) => sku.id === skuId && sku.availableForSale)) return;
    const session = consumerToken();
    if (!session) {
      this.setData({ message: '请先微信登录后加入购物车。' });
      return;
    }
    const productId = this.data.product.id;
    const sequence = this.readSequence;
    const canPublish = () =>
      !this.wasHidden &&
      !this.pageClosed &&
      this.readSequence === sequence &&
      this.data.product?.id === productId &&
      consumerToken() === session;
    this.addInFlight = true;
    this.setData({ addingSku: skuId, message: '' });
    try {
      await addCartItem(skuId, 1);
      if (canPublish()) this.setData({ message: '已加入购物车' });
    } catch {
      if (canPublish())
        this.setData({ message: '加入结果未确认，请先查看购物车再重试，避免重复添加。' });
    } finally {
      this.addInFlight = false;
      if (!this.pageClosed) {
        this.setData({ addingSku: '' });
        if (!this.wasHidden && consumerToken() !== session)
          this.setData({ message: '登录状态已变化，请核对当前账号的购物车。' });
        else if (
          !this.wasHidden &&
          this.readSequence !== sequence &&
          this.data.product?.id === productId
        )
          this.setData({ message: '加入结果请以购物车为准，重试前请先核对。' });
      }
    }
  },
  coverError(event: WechatMiniprogram.TouchEvent) {
    if (this.wasHidden || this.pageClosed) return;
    const product = this.data.product;
    const id = String(event.currentTarget.dataset.id ?? '');
    const failedUrl = String(event.currentTarget.dataset.src ?? '');
    // A previous image may fail after a new product/cover has already loaded.
    if (!product || product.id !== id || !failedUrl || product.displayCoverUrl !== failedUrl)
      return;
    // If the main image fails in WeChat, use the remaining merchant gallery
    // pictures before showing an empty cover. Remove each attempted picture
    // from the gallery so repeated load failures cannot cycle forever.
    const fallbackIndex = product.gallery.findIndex(
      (image) => image.url && image.url !== failedUrl,
    );
    if (fallbackIndex === -1) {
      this.setData({ 'product.displayCoverUrl': '' });
      return;
    }
    const fallback = product.gallery[fallbackIndex]!.url;
    this.setData({
      'product.displayCoverUrl': fallback,
      'product.gallery': product.gallery.map((image, index) =>
        index === fallbackIndex ? { ...image, url: '' } : image,
      ),
    });
  },
  galleryError(event: WechatMiniprogram.TouchEvent) {
    if (this.wasHidden || this.pageClosed) return;
    const product = this.data.product;
    const id = String(event.currentTarget.dataset.id ?? '');
    const index = Number(event.currentTarget.dataset.index);
    const failedUrl = String(event.currentTarget.dataset.src ?? '');
    if (
      !product ||
      product.id !== id ||
      !Number.isInteger(index) ||
      index < 0 ||
      !failedUrl ||
      product.gallery[index]?.url !== failedUrl
    )
      return;
    this.setData({
      'product.gallery': product.gallery.map((image, current) =>
        current === index ? { ...image, url: '' } : image,
      ),
    });
  },
  previewGallery(event: WechatMiniprogram.TouchEvent) {
    if (this.wasHidden || this.pageClosed) return;
    const product = this.data.product;
    const id = String(event.currentTarget.dataset.id ?? '');
    const current = String(event.currentTarget.dataset.src ?? '');
    if (!product || product.id !== id || !current) return;
    const urls = [
      ...new Set(
        [product.displayCoverUrl, ...product.gallery.map((image) => image.url)].filter(Boolean),
      ),
    ];
    if (urls.includes(current)) void wx.previewImage({ current, urls });
  },
  openCart() {
    if (!isPublicTransactionEnabled() || this.addInFlight || this.wasHidden || this.pageClosed)
      return;
    void wx.navigateTo({
      url: this.data.storeId
        ? `/pages/cart/cart?storeId=${encodeURIComponent(this.data.storeId)}`
        : '/pages/cart/cart',
    });
  },
});
