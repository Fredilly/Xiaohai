import { expect, test } from '@playwright/test';

const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  east: '22222222-2222-4222-8222-222222222222',
  south: '33333333-3333-4333-8333-333333333333',
  region: '44444444-4444-4444-8444-444444444444',
  product: '55555555-5555-4555-8555-555555555555',
  sku: '66666666-6666-4666-8666-666666666666',
};

const store = (id: string, code: string, name: string) => ({
  id,
  code,
  name,
  region: { id: ids.region, code: 'R1', name: '区域', countryCode: 'CN', countryName: '中国' },
  countryCode: 'CN',
  countryName: '中国',
  city: '成都',
  timezone: 'Asia/Shanghai',
  addressLine: '测试地址',
  latitude: 30.6,
  longitude: 104.1,
  phone: null,
  openingHoursText: null,
  services: [],
  franchisee: null,
  operationalStatus: 'ACTIVE',
});

const item = {
  storeId: ids.east,
  productId: ids.product,
  productName: '共享商品',
  description: null,
  productStatus: 'ACTIVE',
  coverUrl: null,
  bookTitle: null,
  author: null,
  isbn: null,
  publisher: null,
  skuId: ids.sku,
  skuCode: 'SKU-1',
  skuName: '标准',
  skuStatus: 'ACTIVE',
  priceMinor: 1200,
  availableForSale: true,
  onHand: 5,
  reserved: 0,
  rentalReserved: 0,
  available: 5,
  inventoryVersion: 1,
  productVersion: 1,
  bookVersion: 0,
  editionVersion: 0,
  skuVersion: 1,
  localVersion: 1,
  shelfLocation: null,
  storeNote: null,
  displayInfo: null,
};

test('HQ store save cannot be dismissed or switched while in flight', async ({ page }) => {
  let releasePreview!: () => void;
  const previewGate = new Promise<void>((resolve) => (releasePreview = resolve));
  let previewStarted!: () => void;
  const previewStartedPromise = new Promise<void>((resolve) => (previewStarted = resolve));

  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'e2e-session'));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['catalog.manage'],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/catalog/products') {
      return route.fulfill({ json: { offset: 0, limit: 30, hasMore: false, products: [] } });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: { stores: [store(ids.east, 'EAST', '东门店'), store(ids.south, 'SOUTH', '南门店')] },
      });
    }
    if (path === `/api/v1/staff/catalog/stores/${ids.east}/items` && method === 'GET') {
      return route.fulfill({
        json: { storeId: ids.east, offset: 0, limit: 30, hasMore: false, items: [item] },
      });
    }
    if (path === `/api/v1/staff/catalog/stores/${ids.south}/items` && method === 'GET') {
      return route.fulfill({
        json: { storeId: ids.south, offset: 0, limit: 30, hasMore: false, items: [] },
      });
    }
    if (path.endsWith('/preview') && method === 'POST') {
      previewStarted();
      await previewGate;
      return route.fulfill({
        json: {
          impact: { sharedFields: [], affectedStoreCount: 0, affectedStoreIds: [] },
          previewToken: null,
        },
      });
    }
    if (path.endsWith(`/items/${ids.sku}`) && method === 'PATCH') {
      return route.fulfill({ json: { ok: true } });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });

  await page.goto('/#/catalog');
  await page.getByText('门店商品资料（跨门店编辑）').click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /总部编辑商品/ });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel('本店备注').fill('保存中的内容');
  await dialog.getByRole('button', { name: '保存正式资料' }).click();
  await previewStartedPromise;

  await expect(page.getByLabel('管理门店')).toBeDisabled();
  await expect(page.getByRole('button', { name: '关闭总部商品编辑' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeVisible();
  await page
    .locator('.catalog-editor-overlay')
    .last()
    .click({ position: { x: 5, y: 5 } });
  await expect(dialog).toBeVisible();

  releasePreview();
  await expect(dialog).toBeHidden();
  await expect(page.getByLabel('管理门店')).toBeEnabled();
});
