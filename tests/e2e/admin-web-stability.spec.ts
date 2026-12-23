import { expect, test } from '@playwright/test';

const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  region: '44444444-4444-4444-8444-444444444444',
  session: '55555555-5555-4555-8555-555555555555',
  active: '22222222-2222-4222-8222-222222222222',
  inactive: '33333333-3333-4333-8333-333333333333',
};

const store = (id: string, code: string, name: string, operationalStatus: string) => ({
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
  operationalStatus,
});

test('a 401 ends the session once and returns to the existing login flow', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'old-token'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        status: 401,
        json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/dashboard');
  await expect(page.getByRole('heading', { name: '总部运营后台' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('staff_session_token'))).toBeNull();
});

test('a late 401 from an old request cannot clear a newer session', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'old-token'));
  await page.route('**/api/v1/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      await gate;
      return route.fulfill({
        status: 401,
        json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/dashboard');
  await page.evaluate(() => sessionStorage.setItem('staff_session_token', 'new-token'));
  release();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem('staff_session_token')))
    .toBe('new-token');
});

test('inventory failure is shown as unavailable, not as a real zero', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['inventory.read', 'stores.read'],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: {
          stores: [
            store(ids.active, 'EAST', '东门店', 'ACTIVE'),
            store(ids.inactive, 'OLD', 'TESTUAT 旧店', 'INACTIVE'),
          ],
        },
      });
    }
    if (path === '/api/v1/staff/inventory') {
      return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/inventory');
  await expect(page.getByText(/库存加载失败/)).toBeVisible();
  await expect(page.getByText(/可用库存：0/)).toHaveCount(0);
  await expect(page.getByRole('option', { name: /东门店/ })).toHaveCount(1);
  await expect(page.getByRole('option', { name: /TESTUAT 旧店/ })).toHaveCount(0);
});

test('a successful empty inventory still shows a real zero', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['inventory.read', 'stores.read'],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: { stores: [store(ids.active, 'EAST', '东门店', 'ACTIVE')] },
      });
    }
    if (path === '/api/v1/staff/inventory') {
      return route.fulfill({ json: { items: [] } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/inventory');
  await expect(page.getByText(/可用库存：0/)).toBeVisible();
});

test('after a 401 the operator signs in again and queries normally', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'expired'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const auth = route.request().headers()['authorization'];
    if (path === '/api/v1/staff/me') {
      return auth === 'Bearer expired'
        ? route.fulfill({ status: 401, json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } } })
        : route.fulfill({
            json: {
              staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
              permissions: ['inventory.read', 'stores.read'],
              dataScopes: [{ type: 'GLOBAL', id: null }],
            },
          });
    }
    if (path === '/api/v1/staff/auth/login' && method === 'POST') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          session: { token: 'fresh', expiresAt: '2026-12-17T00:00:00.000Z' },
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({ json: { stores: [store(ids.active, 'EAST', '东门店', 'ACTIVE')] } });
    }
    if (path === '/api/v1/staff/inventory') return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/dashboard');
  await expect(page.getByRole('heading', { name: '总部运营后台' })).toBeVisible();
  await page.getByLabel('登录账号').fill('hq@example.com');
  await page.getByLabel('密码').fill('secret-password');
  await page.getByRole('button', { name: '登录后台' }).click();
  await expect(page.getByRole('button', { name: '退出' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('staff_session_token'))).toBe('fresh');
});

test('switching store clears old inventory; failure and retry are distinct', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  const inactiveCalls: Record<string, number> = {};
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['inventory.read', 'stores.read'],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: {
          stores: [
            store(ids.active, 'EAST', '东门店', 'ACTIVE'),
            store(ids.inactive, 'SOUTH', '南门店', 'ACTIVE'),
          ],
        },
      });
    }
    if (path === '/api/v1/staff/inventory') {
      const scoped = new URL(route.request().url()).searchParams.get('storeId');
      if (!scoped) {
        return route.fulfill({
          json: {
            items: [
              {
                storeId: ids.active,
                skuId: '77777777-7777-4777-8777-777777777777',
                skuName: '旧库存书',
                skuCode: 'OLD-1',
                onHand: 3,
                reserved: 0,
                rentalReserved: 0,
                available: 3,
                version: 1,
              },
            ],
          },
        });
      }
      inactiveCalls[scoped] = (inactiveCalls[scoped] ?? 0) + 1;
      if (inactiveCalls[scoped] === 1) {
        return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
      }
      return route.fulfill({ json: { items: [] } });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/inventory');
  await expect(page.getByText('旧库存书')).toBeVisible();
  await page.getByLabel('门店筛选').selectOption(ids.inactive);
  await expect(page.getByText(/库存加载失败/)).toBeVisible();
  await expect(page.getByText('旧库存书')).toHaveCount(0);
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByText(/可用库存：0/)).toBeVisible();
  await expect(page.getByText('旧库存书')).toHaveCount(0);
});

test('inactive-only authorization cannot start Meiping preflight', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  let preflightCalls = 0;
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['inventory.receive', 'stores.read'],
          dataScopes: [{ type: 'STORE', id: ids.inactive }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: { stores: [store(ids.inactive, 'OLD', 'TESTUAT 旧店', 'INACTIVE')] },
      });
    }
    if (route.request().method() === 'POST') preflightCalls += 1;
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/meiping');
  const selector = page.getByRole('combobox', { name: '授权门店', exact: true });
  await expect(selector).toBeEnabled();
  await expect(selector).toHaveValue('');
  await expect(selector.locator('option')).toHaveCount(1);
  await page.locator('input[type=file]').setInputFiles({
    name: 'test.xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    buffer: Buffer.from('synthetic fixture'),
  });
  await expect(page.getByRole('button', { name: '开始只读预检查' })).toBeDisabled();
  expect(preflightCalls).toBe(0);
});

test('rental and fulfillment failures are explicit and retryable', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: ['rental.read', 'fulfillment.read'],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    return route.fulfill({ status: 500, json: { error: { code: 'INTERNAL_ERROR' } } });
  });
  await page.goto('/#/rental');
  await expect(page.getByText('租借记录加载失败。')).toBeVisible();
  await expect(page.getByText('当前范围没有租借记录。')).toHaveCount(0);
  await page.getByRole('button', { name: '自提 / 配送' }).click();
  await expect(page.getByText('履约记录加载失败。')).toBeVisible();
  await expect(page.getByText('当前范围没有履约记录。')).toHaveCount(0);
});
const pageData = (storeId: string) => ({
  sessionId: ids.session,
  storeId,
  sourceChecksum: 'a'.repeat(64),
  status: 'DRAFT',
  approved: false,
  catalogOrInventoryWritten: false,
  totalRows: 1,
  offset: 0,
  limit: 25,
  items: [],
});

test('inactive store history is read-only even for an active-store editor', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions: [
            'inventory.receive',
            'inventory.stocktake',
            'stores.read',
            'meiping.import.preview',
          ],
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: {
          stores: [
            store(ids.active, 'EAST', '东门店', 'ACTIVE'),
            store(ids.inactive, 'OLD', 'TESTUAT 旧店', 'INACTIVE'),
          ],
        },
      });
    }
    if (path === '/api/v1/staff/migrations/meiping/review-sessions') {
      const storeId = url.searchParams.get('storeId') ?? '';
      return route.fulfill({
        json: {
          storeId,
          offset: 0,
          limit: 20,
          hasMore: false,
          items: [
            {
              id: ids.session,
              storeId,
              status: 'DRAFT',
              sourceChecksum: 'a'.repeat(64),
              totalRows: 1,
              savedDecisions: 0,
              createdAt: '2026-12-15T00:00:00.000Z',
              approved: false,
              catalogOrInventoryWritten: false,
            },
          ],
        },
      });
    }
    if (path === `/api/v1/staff/migrations/meiping/review-sessions/${ids.session}`) {
      return route.fulfill({ json: pageData(url.searchParams.get('storeId') ?? '') });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/meiping');
  const operational = page.getByRole('combobox', { name: '授权门店', exact: true });
  await operational.selectOption(ids.active);
  await expect(operational.getByRole('option', { name: /TESTUAT 旧店/ })).toHaveCount(0);
  const history = page.getByLabel('停用门店历史审核查询');
  await expect(history).toBeVisible();
  const historyRequest = page.waitForRequest(
    (request) =>
      request.url().includes('/review-sessions?') && request.url().includes(ids.inactive),
  );
  await history.selectOption(ids.inactive);
  await historyRequest;
  await page.getByRole('button', { name: '继续审核' }).click();
  await expect(page.getByText(/继续审核只读取已保存的草稿/)).toBeVisible();
  await expect(page.getByRole('button', { name: '载入已有批次' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '记录独立最终批准' })).toHaveCount(0);
});

test('store-scoped HQ accounts see an explicit notice for a restricted catalog route', async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  const requestedPaths: string[] = [];
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requestedPaths.push(path);
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'limited@example.com' },
          permissions: ['stores.read'],
          dataScopes: [{ type: 'STORE', id: ids.active }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: { stores: [store(ids.active, 'EAST', '东门店', 'ACTIVE')] },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto('/#/catalog');
  await expect(page.getByRole('alert')).toContainText('当前账号没有此功能的访问权限');
  await expect(page.getByText('可见门店')).toBeVisible();
  await expect(page.getByText('库存 SKU')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '图书 / 商品' })).toHaveCount(0);
  await page.getByRole('button', { name: '返回工作台' }).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  const allowedPaths = ['/api/v1/staff/me', '/api/v1/staff/stores'];
  expect(requestedPaths.every((path) => allowedPaths.includes(path))).toBe(true);
});
