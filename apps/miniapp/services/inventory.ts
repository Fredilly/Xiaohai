import type {
  InventoryAvailability,
  PublicInventoryItem,
  PublicInventoryQuery,
  PublicStoreProductItem,
} from '@xiaohai/contracts/inventory';
import { getApiBaseUrl } from '../config';

export type InventoryQuery = Omit<PublicInventoryQuery, 'availability'> & {
  availability?: InventoryAvailability;
};

export class InventoryApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly apiCode: string | undefined,
  ) {
    super(`Inventory API ${statusCode}`);
  }
}

async function request<T>(path: string): Promise<T> {
  const response = await new Promise<WechatMiniprogram.RequestSuccessCallbackResult>(
    (resolve, reject) =>
      wx.request({
        timeout: 10000,
        url: `${getApiBaseUrl()}${path}`,
        method: 'GET',
        success: resolve,
        fail: reject,
      }),
  );

  if (response.statusCode < 200 || response.statusCode >= 300) {
    const data: unknown = response.data;
    const error = data && typeof data === 'object' && 'error' in data ? data.error : undefined;
    const apiCode =
      error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code
        : undefined;
    throw new InventoryApiError(response.statusCode, apiCode);
  }
  return response.data as T;
}

function buildQuery(input: InventoryQuery) {
  const params: string[] = [];
  const append = (key: string, value: string | number | undefined) => {
    if (value === undefined || value === '') return;
    params.push(`${key}=${encodeURIComponent(String(value))}`);
  };

  append('q', input.q?.trim());
  append('availability', input.availability);
  append('storeId', input.storeId);
  append('skuId', input.skuId);
  append('regionId', input.regionId);
  append('city', input.city?.trim());
  append('latitude', input.latitude);
  append('longitude', input.longitude);
  append('radiusKm', input.radiusKm);
  append('limit', input.limit);
  return params.length ? `?${params.join('&')}` : '';
}

export const searchInventory = (query: InventoryQuery = {}) =>
  request<{ items: PublicInventoryItem[] }>(`/api/v1/inventory/books${buildQuery(query)}`).then(
    (result) => result.items,
  );

/** A separate public, store-scoped lookup for non-book merchandise. */
export const searchStoreProducts = (query: {
  storeId: string;
  skuId?: string;
  q?: string;
  limit?: number;
}) =>
  request<{ items: PublicStoreProductItem[] }>(
    `/api/v1/inventory/products${buildQuery(query)}`,
  ).then((result) => result.items);
