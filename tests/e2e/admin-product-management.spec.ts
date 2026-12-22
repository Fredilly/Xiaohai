import { expect, test, type Page, type Route } from '@playwright/test';
import { randomUUID } from 'node:crypto';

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
    lookupHandler?: (route: Route, call: number) => Promise<void> | void;
    listHandler?: (route: Route, url: URL, call: number) => Promise<void> | void;
    catalogHandler?: (route: Route, call: number) => Promise<void> | void;
    storesHandler?: (route: Route) => Promise<void> | void;
    createHandler?: (route: Route) => Promise<void> | void;
  } = {},
) {
  const permissions = options.permissions ?? ['catalog.manage', 'stores.read', 'catalog.edit'];
  let lookupCalls = 0;
  let listCalls = 0;
  let catalogCalls = 0;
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
      if (options.storesHandler) return options.storesHandler(route);
      return route.fulfill({ json: { stores: [store] } });
    }
    if (path === '/api/v1/staff/catalog/products' && method === 'GET') {
      listCalls += 1;
      if (options.listHandler) return options.listHandler(route, url, listCalls);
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
      lookupCalls += 1;
      if (options.lookupHandler) return options.lookupHandler(route, lookupCalls);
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
      if (options.createHandler) return options.createHandler(route);
      return route.fulfill({ status: 201, json: product });
    }
    if (path.startsWith('/api/v1/staff/catalog/stores/') && path.endsWith('/items')) {
      catalogCalls += 1;
      if (options.catalogHandler) return options.catalogHandler(route, catalogCalls);
      return route.fulfill({ status: 404, json: {} });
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
  await page.getByLabel('参考价（人民币元，不覆盖门店售价）').fill('31.00');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText(/冲突/)).toBeVisible();
  await expect(page.getByRole('button', { name: '重新加载最新商品资料' })).toBeVisible();
});

test('deferred lookup fills only blanks and never overwrites manual title or price', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await setup(page, {
    lookupHandler: async (route) => {
      await gate;
      await route.fulfill({
        json: {
          source: 'OPEN_LIBRARY',
          existingProductId: null,
          book: {
            title: 'OL 书名',
            author: 'OL 作者',
            isbn: '9787554854488',
            publisher: 'OL 出版社',
            coverUrl: 'https://covers.example.invalid/x.jpg',
          },
          suggestedPriceMinor: 9999,
        },
      });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await page.getByLabel('图书名称').fill('人工书名');
  await page.getByLabel('参考价（人民币元，不覆盖门店售价）').fill('12.00');
  release();
  await expect(page.getByRole('status').filter({ hasText: 'Open Library' })).toBeVisible();
  await expect(page.getByLabel('图书名称')).toHaveValue('人工书名');
  await expect(page.getByLabel('作者')).toHaveValue('OL 作者');
  await expect(page.getByLabel('出版社')).toHaveValue('OL 出版社');
  await expect(page.getByLabel('参考价（人民币元，不覆盖门店售价）')).toHaveValue('12.00');
  await expect(page.getByLabel('封面 URL')).toHaveValue('');
});

test('the same unchanged ISBN is queried only once across Enter, button and blur', async ({
  page,
}) => {
  let calls = 0;
  await setup(page, {
    lookupHandler: async (route) => {
      calls += 1;
      await route.fulfill({
        json: {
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
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByRole('status').filter({ hasText: 'Open Library' })).toBeVisible();
  await isbn.press('Enter');
  await isbn.blur();
  await expect.poll(() => calls).toBe(1);
});

test('a real create succeeds after a failed lookup with manual data', async ({ page }) => {
  let created = 0;
  await setup(page, {
    lookupStatus: 500,
    createHandler: async (route) => {
      created += 1;
      await route.fulfill({ status: 201, json: product });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByText(/检索失败/)).toBeVisible();
  await page.getByLabel('图书名称').fill('手工书名');
  await page.getByLabel('作者').fill('手工作者');
  await page.getByLabel('SKU 名称').fill('标准');
  await page.getByLabel('参考价（人民币元，不覆盖门店售价）').fill('10.00');
  await page.getByRole('button', { name: '保存' }).click();
  await expect.poll(() => created).toBe(1);
  await expect(page.getByRole('heading', { name: '新增商品' })).toHaveCount(0);
});

test('cross-store editor distinguishes a failed load from a genuine empty list', async ({
  page,
}) => {
  let status = 500;
  await setup(page, {
    catalogHandler: async (route) => {
      if (status === 500) return route.fulfill({ status: 500, json: {} });
      return route.fulfill({
        json: { storeId: ids.store, offset: 0, limit: 30, hasMore: false, items: [] },
      });
    },
  });
  await page.getByText('门店商品资料（跨门店编辑）').click();
  await expect(page.getByRole('alert').filter({ hasText: '无法读取门店商品资料' })).toBeVisible();
  await expect(page.getByText('当前门店暂无库存关联商品')).toHaveCount(0);
  status = 200;
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByText('当前门店暂无库存关联商品')).toBeVisible();
});

test('search from page 2 resets to offset 0 and the old page response cannot win', async ({
  page,
}) => {
  let releasePage2!: () => void;
  const page2Gate = new Promise<void>((resolve) => (releasePage2 = resolve));
  const many = Array.from({ length: 30 }, () => ({
    ...product,
    id: randomUUID(),
    skuId: randomUUID(),
    sku: { ...product.sku, id: randomUUID(), code: `SKU-${randomUUID().slice(0, 6)}` },
  }));
  await setup(page, {
    listHandler: async (route, url) => {
      const q = url.searchParams.get('q');
      const offset = Number(url.searchParams.get('offset'));
      if (q === '水浒') {
        return route.fulfill({
          json: {
            offset: 0,
            limit: 30,
            hasMore: false,
            products: [{ ...product, name: '搜索结果商品' }],
          },
        });
      }
      if (offset === 30) {
        await page2Gate;
        return route.fulfill({
          json: {
            offset: 30,
            limit: 30,
            hasMore: false,
            products: [{ ...product, name: '第二页商品' }],
          },
        });
      }
      return route.fulfill({ json: { offset: 0, limit: 30, hasMore: true, products: many } });
    },
  });
  await page.getByRole('button', { name: '下一页' }).click();
  await page.getByPlaceholder('搜索商品名称、ISBN 或编码').fill('水浒');
  await page.getByPlaceholder('搜索商品名称、ISBN 或编码').press('Enter');
  await expect(page.getByText('搜索结果商品')).toBeVisible();
  releasePage2();
  await page.waitForTimeout(300);
  await expect(page.getByText('第二页商品')).toHaveCount(0);
  await expect(page.getByText('搜索结果商品')).toBeVisible();
});

test('a newly scanned ISBN is not suppressed by the previous in-flight lookup', async ({
  page,
}) => {
  let releaseA!: () => void;
  const gateA = new Promise<void>((resolve) => (releaseA = resolve));
  await setup(page, {
    lookupHandler: async (route) => {
      const isbn = new URL(route.request().url()).searchParams.get('code') ?? '';
      if (isbn === '9787554854488') {
        await gateA;
        return route.fulfill({
          json: {
            source: 'OPEN_LIBRARY',
            existingProductId: null,
            book: { title: 'A 书', author: 'A 作者', isbn, publisher: 'A 出版社', coverUrl: null },
            suggestedPriceMinor: null,
          },
        });
      }
      return route.fulfill({
        json: {
          source: 'OPEN_LIBRARY',
          existingProductId: null,
          book: { title: 'B 书', author: 'B 作者', isbn, publisher: 'B 出版社', coverUrl: null },
          suggestedPriceMinor: null,
        },
      });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await isbn.fill('9787544222976');
  await isbn.press('Enter');
  await expect(page.getByLabel('图书名称')).toHaveValue('B 书');
  releaseA();
  await page.waitForTimeout(300);
  await expect(page.getByLabel('图书名称')).toHaveValue('B 书');
  await expect(page.getByLabel('作者')).toHaveValue('B 作者');
});

test('an explicitly cleared manual field stays cleared after a lookup', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await setup(page, {
    lookupHandler: async (route) => {
      await gate;
      await route.fulfill({
        json: {
          source: 'OPEN_LIBRARY',
          existingProductId: null,
          book: {
            title: '查询书名',
            author: '查询作者',
            isbn: '9787554854488',
            publisher: '查询出版社',
            coverUrl: null,
          },
          suggestedPriceMinor: null,
        },
      });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await page.getByLabel('图书名称').fill('临时内容');
  await page.getByLabel('图书名称').fill('');
  release();
  await expect(page.getByLabel('作者')).toHaveValue('查询作者');
  await expect(page.getByLabel('图书名称')).toHaveValue('');
});

test('the lookup button retries after not-found while Enter stays deduped', async ({ page }) => {
  let calls = 0;
  await setup(page, {
    lookupHandler: async (route) => {
      calls += 1;
      await route.fulfill({
        json: {
          source: 'NOT_FOUND',
          existingProductId: null,
          book: null,
          suggestedPriceMinor: null,
        },
      });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9780000000019');
  await isbn.press('Enter');
  await expect(page.getByText(/未找到该编码/)).toBeVisible();
  await page.getByRole('button', { name: '检索已有资料' }).click();
  await expect.poll(() => calls).toBe(2);
  await isbn.press('Enter');
  await expect.poll(() => calls).toBe(2);
});

for (const oldAFirst of [true, false]) {
  const timing = oldAFirst ? 'old A during new A' : 'old A last';
  test(`A-B-A keeps the newest lookup (${timing})`, async ({ page }) => {
    const gates = Array.from({ length: 3 }, () => {
      let release!: () => void;
      const pending = new Promise<void>((resolve) => (release = resolve));
      return { pending, release };
    });
    let calls = 0;
    await setup(page, {
      lookupHandler: async (route, call) => {
        calls += 1;
        await gates[call - 1]!.pending;
        const isbn = new URL(route.request().url()).searchParams.get('code') ?? '';
        await route.fulfill({
          json: {
            source: 'OPEN_LIBRARY',
            existingProductId: null,
            book: {
              title: `查询结果 ${call}`,
              author: `作者 ${call}`,
              isbn,
              publisher: '测试出版社',
              coverUrl: null,
            },
            suggestedPriceMinor: null,
          },
        });
      },
    });
    try {
      await page.getByRole('button', { name: '新增商品' }).click();
      const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
      await isbn.fill('9787554854488');
      await isbn.press('Enter');
      await expect.poll(() => calls).toBe(1);
      await isbn.fill('9787544222976');
      await isbn.press('Enter');
      await expect.poll(() => calls).toBe(2);
      await isbn.fill('9787554854488');
      await isbn.press('Enter');
      await expect.poll(() => calls).toBe(3);
      const save = page.getByRole('button', { name: '保存' });
      await expect(save).toBeDisabled();
      gates[1]!.release();
      if (oldAFirst) {
        const oldReply = page.waitForResponse((response) =>
          response.url().includes('code=9787554854488'),
        );
        gates[0]!.release();
        await (await oldReply).finished();
        await expect(save).toBeDisabled();
      }
      gates[2]!.release();
      await expect(page.getByLabel('图书名称')).toHaveValue('查询结果 3');
      await expect(page.getByLabel('作者')).toHaveValue('作者 3');
      await expect(save).toBeEnabled();
      if (!oldAFirst) {
        const oldReply = page.waitForResponse((response) =>
          response.url().includes('code=9787554854488'),
        );
        gates[0]!.release();
        await (await oldReply).finished();
      }
      await isbn.press('Enter');
      await isbn.blur();
      await expect.poll(() => calls).toBe(3);
      await expect(page.getByLabel('图书名称')).toHaveValue('查询结果 3');
      await expect(save).toBeEnabled();
    } finally {
      gates.forEach(({ release }) => release());
    }
  });
}

test('changing product type clears duplicate ISBN state and book-specific manual edits', async ({
  page,
}) => {
  let created: Record<string, unknown> | undefined;
  await setup(page, {
    lookup: {
      source: 'LOCAL',
      existingProductId: ids.product,
      book: { ...product.book, coverUrl: null },
      suggestedPriceMinor: 3000,
    },
    createHandler: async (route) => {
      created = route.request().postDataJSON() as Record<string, unknown>;
      await route.fulfill({ status: 201, json: product });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await page.getByLabel('图书名称').fill('人工书名');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  const save = page.getByRole('button', { name: '保存' });
  await expect(page.getByText(/该 ISBN 已有商品/)).toBeVisible();
  await expect(save).toBeDisabled();
  await page.getByRole('radio', { name: '普通商品' }).check();
  await expect(page.getByText(/该 ISBN 已有商品/)).toHaveCount(0);
  await expect(save).toBeEnabled();
  await page.getByRole('radio', { name: '图书商品' }).check();
  await expect(isbn).toHaveValue('');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByLabel('图书名称')).toHaveValue(product.book.title);
  await expect(save).toBeDisabled();
  await page.getByRole('radio', { name: '普通商品' }).check();
  await page.getByLabel('商品名', { exact: true }).fill('测试普通商品');
  await page.getByLabel('SKU 编码').fill('NORMAL-001');
  await page.getByLabel('参考价（人民币元，不覆盖门店售价）').fill('10.00');
  await save.click();
  await expect.poll(() => created?.book).toBeNull();
  await expect(page.getByRole('heading', { name: '新增商品' })).toHaveCount(0);
});

test('failed lookup is not repeated automatically and can be retried explicitly', async ({
  page,
}) => {
  let calls = 0;
  await setup(page, {
    lookupHandler: async (route) => {
      calls += 1;
      await route.fulfill({ status: 500, json: {} });
    },
  });
  await page.getByRole('button', { name: '新增商品' }).click();
  const isbn = page.getByLabel('图书编码（ISBN / 可扫描条码）');
  await isbn.fill('9787554854488');
  await isbn.press('Enter');
  await expect(page.getByText(/检索失败/)).toBeVisible();
  await isbn.press('Enter');
  await isbn.blur();
  await expect.poll(() => calls).toBe(1);
  await page.getByRole('button', { name: '检索已有资料' }).click();
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByText(/检索失败/)).toBeVisible();
});

test('cross-store editor selects the first active store, not an inactive store', async ({
  page,
}) => {
  const inactive = {
    ...store,
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Inactive store',
    operationalStatus: 'INACTIVE',
  };
  const requested: string[] = [];
  await setup(page, {
    storesHandler: (route) => route.fulfill({ json: { stores: [inactive, store] } }),
    catalogHandler: (route) => {
      requested.push(new URL(route.request().url()).pathname);
      return route.fulfill({
        json: { storeId: ids.store, offset: 0, limit: 30, hasMore: false, items: [] },
      });
    },
  });
  await page.getByText('门店商品资料（跨门店编辑）').click();
  await expect(page.getByLabel('管理门店')).toHaveValue(ids.store);
  await expect(page.getByText('当前门店暂无库存关联商品')).toBeVisible();
  expect(requested.length).toBeGreaterThan(0);
  expect(requested.every((path) => path.includes(ids.store))).toBe(true);
});

test('cross-store editor handles an empty store scope without loading forever', async ({ page }) => {
  let catalogCalls = 0;
  await setup(page, {
    storesHandler: (route) => route.fulfill({ json: { stores: [] } }),
    catalogHandler: (route) => {
      catalogCalls += 1;
      return route.fulfill({ status: 404, json: {} });
    },
  });
  await page.getByText('门店商品资料（跨门店编辑）').click();
  await expect(page.getByText('当前没有可管理的营业门店。')).toBeVisible();
  await expect(page.getByLabel('管理门店')).toBeDisabled();
  await expect(page.getByText('正在加载门店商品资料…')).toHaveCount(0);
  expect(catalogCalls).toBe(0);
});

test('cross-store editor can retry a failed store scope request', async ({ page }) => {
  let attempts = 0;
  await setup(page, {
    storesHandler: (route) => {
      attempts += 1;
      return attempts === 1
        ? route.fulfill({ status: 500, json: {} })
        : route.fulfill({ json: { stores: [store] } });
    },
    catalogHandler: (route) =>
      route.fulfill({
        json: { storeId: ids.store, offset: 0, limit: 30, hasMore: false, items: [] },
      }),
  });
  await page.getByText('门店商品资料（跨门店编辑）').click();
  const error = page.getByRole('alert').filter({ hasText: '无法读取总部门店范围' });
  await expect(error).toBeVisible();
  await error.getByRole('button', { name: '重试' }).click();
  await expect(page.getByLabel('管理门店')).toHaveValue(ids.store);
  await expect(page.getByText('当前门店暂无库存关联商品')).toBeVisible();
});
