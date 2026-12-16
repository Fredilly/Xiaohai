import { expect, test, type Page } from '@playwright/test';

const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  region: '44444444-4444-4444-8444-444444444444',
  store: '22222222-2222-4222-8222-222222222222',
  product: '55555555-5555-4555-8555-555555555555',
  sku: '66666666-6666-4666-8666-666666666666',
  book: '77777777-7777-4777-8777-777777777777',
  edition: '88888888-8888-4888-8888-888888888888',
};

const store = {
  id: ids.store,
  code: 'EAST',
  name: '胖竹书店（东门店）',
  region: { id: ids.region, code: 'CD', name: '成都', countryCode: 'CN', countryName: '中国' },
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
};

const product = {
  id: ids.product,
  skuId: ids.sku,
  bookId: ids.book,
  editionId: ids.edition,
  name: '水浒传',
  description: null,
  coverUrl: null,
  mediaUrls: [],
  status: 'DRAFT',
  bookVersion: 0,
  editionVersion: 0,
  productVersion: 0,
  skuVersion: 0,
  book: {
    title: '水浒传',
    author: '(明)施耐庵等',
    isbn: '9787554854488',
    publisher: '广东教育出版社',
  },
  sku: {
    id: ids.sku,
    code: 'MP-41a8cc03-000002',
    name: '标准',
    priceMinor: 3000,
    status: 'ACTIVE',
    availableForSale: false,
  },
};

async function setup(
  page: Page,
  options: {
    permissions?: string[];
    listStatus?: number;
    lookupStatus?: number;
    lookup?: Record<string, unknown>;
    updateStatus?: number;
  } = {},
) {
  const permissions = options.permissions ?? ['catalog.manage', 'stores.read', 'catalog.edit'];
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions,
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({ json: { stores: [store] } });
    }
    if (path === '/api/v1/staff/catalog/products' && method === 'GET') {
      return options.listStatus
        ? route.fulfill({
            status: options.listStatus,
            json: { error: { code: 'STAFF_FORBIDDEN' } },
          })
        : route.fulfill({
            json: { offset: 0, limit: 30, hasMore: false, products: [product] },
          });
    }
    if (path === '/api/v1/staff/catalog/books/lookup' && method === 'GET') {
      return route.fulfill({
        status: options.lookupStatus ?? 200,
        json: options.lookup ?? {
          source: 'OPEN_LIBRARY',
          existingProductId: null,
          book: {
            title: '水浒传',
            author: '(明)施耐庵等',
            isbn: '9787554854488',
            publisher: '广东教育出版社',
            coverUrl: null,
          },
          suggestedPriceMinor: null,
        },
      });
    }
    if (path.endsWith('/preview') && method === 'POST') {
      return route.fulfill({
        json: {
          impact: { sharedFields: [], affectedStoreCount: 0, affectedStoreIds: [] },
          previewToken: 'preview-token',
        },
      });
    }
    if (path.match(/\/api\/v1\/staff\/catalog\/products\/[^/]+$/) && method === 'PUT') {
      return options.updateStatus
        ? route.fulfill({
            status: options.updateStatus,
            json: { error: { code: 'CONFLICT', message: '商品或图书资料冲突，不能覆盖。' } },
          })
        : route.fulfill({ json: product });
    }
    if (path === '/api/v1/staff/catalog/products' && method === 'POST') {
      return route.fulfill({ status: 201, json: product });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/catalog');
  await expect(page.getByRole('heading', { name: '图书与商品' })).toBeVisible();
}

test('permission denial is explicit', async ({ page }) => {
  await setup(page, { listStatus: 403 });
  await expect(page.getByText('当前账号没有商品管理权限。')).toBeVisible();
});

test('scanner/manual ISBN lookup prefills title, author and publisher', async ({ page }) => {
  await setup(page);
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Open Library' })).toBeVisible();
  await expect(page.getByLabel('图书名称')).toHaveValue('水浒传');
  await expect(page.getByLabel('作者')).toHaveValue('(明)施耐庵等');
  await expect(page.getByLabel('出版社')).toHaveValue('广东教育出版社');
});

test('not found and upstream failure still allow manual entry', async ({ page }) => {
  await setup(page, {
    lookup: { source: 'NOT_FOUND', existingProductId: null, book: null, suggestedPriceMinor: null },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9780000000019');
  await isbn.press('Enter');
  await expect(page.getByText(/未找到该编码/)).toBeVisible();
  await page.getByLabel('图书名称').fill('手工书名');
  await expect(page.getByLabel('图书名称')).toHaveValue('手工书名');
});

test('lookup failure does not block manual entry', async ({ page }) => {
  await setup(page, { lookupStatus: 500 });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByText(/检索失败/)).toBeVisible();
  await page.getByLabel('图书名称').fill('失败后手填');
  await expect(page.getByLabel('图书名称')).toHaveValue('失败后手填');
});

test('existing ISBN points to the existing product and blocks duplicate creation', async ({
  page,
}) => {
  await setup(page, {
    lookup: {
      source: 'LOCAL',
      existingProductId: ids.product,
      book: {
        title: '水浒传',
        author: '(明)施耐庵等',
        isbn: '9787554854488',
        publisher: '广东教育出版社',
        coverUrl: null,
      },
      suggestedPriceMinor: 3000,
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByText(/该 ISBN 已有商品/)).toBeVisible();
  await expect(page.getByRole('button', { name: /查看或编辑已有图书/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '保存' })).toBeDisabled();
});

test('version conflict surfaces the reload path', async ({ page }) => {
  await setup(page, { updateStatus: 409 });
  page.on('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: '编辑' }).click();
  await page.getByLabel('SKU 参考价（人民币元，不覆盖门店售价）').fill('31.00');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText(/冲突/)).toBeVisible();
  await expect(page.getByRole('button', { name: '重新加载最新商品资料' })).toBeVisible();
});
