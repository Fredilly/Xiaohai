import type { Product } from '../services/commerce';
import { resolveEditorialBookCover } from './real-visuals';

export type DisplayProduct = Product & {
  isBook: boolean;
  displayCoverUrl: string;
  galleryUrls: string[];
  displaySubtitle: string;
  displayPriceText: string;
};

/** Keep invalid or private historical image sources out of WeChat image widgets. */
export function publicCatalogImageUrl(candidate: string | null | undefined): string {
  const value = candidate?.trim() ?? '';
  if (!value || value.length > 2048) return '';
  // Do not depend on the URL global in the Mini Program runtime. The API also
  // rejects private/signed media, but cached and older catalog data needs a
  // presentation-side fallback when it contains an unusable image address.
  const match = /^https:\/\/([^/?#\s@:]+)\/[^?#\s]+$/.exec(value);
  if (!match) return '';
  const host = match[1]!.toLowerCase();
  if (
    !host.includes('.') ||
    /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host) ||
    /(?:^|\.)(?:localhost|local|internal|invalid)$/.test(host)
  ) {
    return '';
  }
  return value;
}

/**
 * A non-book merchandise product has no book edition. Do not infer book identity
 * from a matching product name: editorial fallback covers belong to books only.
 */
export function presentCatalogProduct(product: Product): DisplayProduct {
  const isBook = Boolean(product.title || product.author || product.isbn || product.publisher);
  // Prefer real merchant media over title-based fallback art. No separate
  // coverUrl is required when the product already has approved gallery media.
  const merchantCoverUrl = publicCatalogImageUrl(product.coverUrl);
  const mediaUrls = [
    ...new Set((product.mediaUrls ?? []).map(publicCatalogImageUrl).filter(Boolean)),
  ];
  const displayCoverUrl =
    merchantCoverUrl ||
    mediaUrls[0] ||
    (isBook ? resolveEditorialBookCover(product.title ?? product.name, null) : '');

  // Legacy stock can have no recorded author. Never invent an author; show the
  // explicit "作者不详" label so an empty field is not mistaken for a data bug.
  const displaySubtitle = isBook
    ? product.title
      ? product.author || '作者不详'
      : (product.author ?? product.publisher ?? '图书商品')
    : product.skus.length > 1
      ? `${product.skus.length} 种规格`
      : (product.skus[0]?.name ?? '商品详情');

  // A disabled SKU must not set an enticing "starting from" price.
  // Physical store stock is a separate server-side checkout decision.
  const purchasableSkus = product.skus.filter((sku) => sku.availableForSale);
  const lowestPrice = purchasableSkus.reduce<number | null>(
    (min, sku) => (min === null ? sku.priceMinor : Math.min(min, sku.priceMinor)),
    null,
  );
  const displayPriceText =
    lowestPrice === null
      ? product.skus.length === 0
        ? '暂无报价'
        : '暂不可购买'
      : `参考价 ¥${(lowestPrice / 100).toFixed(2)}${purchasableSkus.length > 1 ? ' 起' : ''}`;

  const galleryUrls = [...new Set([displayCoverUrl, ...mediaUrls].filter(Boolean))];
  return { ...product, isBook, displayCoverUrl, galleryUrls, displaySubtitle, displayPriceText };
}
