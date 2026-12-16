import { expect, test, type Page } from '@playwright/test';

const STORE_URL = 'http://127.0.0.1:4175';
const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  region: '44444444-4444-4444-8444-444444444444',
  east: '22222222-2222-4222-8222-222222222222',
  south: '33333333-3333-4333-8333-333333333333',
  old: '55555555-5555-4555-8555-555555555555',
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

const me = (scopeId: string) => ({
  staff: { id: ids.staff, loginIdentifier: 'store@example.com' },
  permissions: ['stores.read', 'inventory.read'],
  dataScopes: [{ type: 'STORE', id: scopeId }],
});

async function routeStore(
  page: Page,
  options: {
    storesByScope: Record<string, ReturnType<typeof store>[]>;
    expiredToken?: string;
  },
) {
  await page.route('**/api/v1/**', (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const auth = route.request().headers()['authorization'] ?? '';
    if (path === '/api/v1/staff/me') {
      if (options.expiredToken && auth === `Bearer ${options.expiredToken}`) {
        return route.fulfill({
          status: 401,
          json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } },
        });
      }
      const scope = url.searchParams.get('scope') ?? ids.east;
      return route.fulfill({ json: me(scope) });
    }
    if (path === '/api/v1/staff/auth/login' && method === 'POST') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'store@example.com' },
          session: { token: 'fresh', expiresAt: '2026-12-17T00:00:00.000Z' },
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      const scope = url.searchParams.get('scope') ?? ids.east;
      return route.fulfill({ json: { stores: options.storesByScope[scope] ?? [] } });
    }
    if (path === '/api/v1/staff/inventory') return route.fulfill({ json: { items: [] } });
    return route.fulfill({ status: 404, json: {} });
  });
}

test('a 401 on Store Web returns to login and a fresh login recovers', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'expired'));
  await routeStore(page, {
    expiredToken: 'expired',
    storesByScope: { [ids.east]: [store(ids.east, 'EAST', '东门店', 'ACTIVE')] },
  });
  await page.goto(STORE_URL);
  await expect(page.getByRole('heading', { name: '胖竹门店工作台' })).toBeVisible();
  await page.getByLabel('登录账号').fill('store@example.com');
  await page.getByLabel('密码').fill('secret-password');
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.getByRole('button', { name: '退出', exact: true })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('staff_session_token'))).toBe('fresh');
});

test('authorized store scope is the only store shown', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await routeStore(page, {
    storesByScope: { [ids.east]: [store(ids.east, 'EAST', '东门店', 'ACTIVE')] },
  });
  await page.goto(STORE_URL);
  const picker = page.getByLabel('当前门店');
  await expect(picker).toBeVisible();
  await expect(picker.locator('option')).toHaveCount(1);
  await expect(picker.locator('option')).toHaveText(/东门店/);
});

test('inactive stores are excluded from the operational store picker', async ({ page }) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await routeStore(page, {
    storesByScope: {
      [ids.east]: [
        store(ids.east, 'EAST', '东门店', 'ACTIVE'),
        store(ids.south, 'SOUTH', '南门店', 'ACTIVE'),
        store(ids.old, 'OLD', 'TESTUAT 旧店', 'INACTIVE'),
      ],
    },
  });
  await page.goto(STORE_URL);
  const picker = page.getByLabel('当前门店');
  await expect(picker.locator('option')).toHaveCount(2);
  await expect(picker.getByRole('option', { name: /TESTUAT 旧店/ })).toHaveCount(0);
  await expect(picker.getByRole('option', { name: /东门店/ })).toHaveCount(1);
  await expect(picker.getByRole('option', { name: /南门店/ })).toHaveCount(1);
});
test('a 401 from an already signed-in inventory request returns to sign-in once and reloads after login', async ({
  page,
}) => {
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'expired'));
  let inventoryCalls = 0;
  const inventoryAuth: string[] = [];
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    const auth = route.request().headers()['authorization'] ?? '';
    if (path === '/api/v1/staff/me') {
      return route.fulfill({ json: me(ids.east) });
    }
    if (path === '/api/v1/staff/auth/login' && method === 'POST') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'store@example.com' },
          session: { token: 'fresh', expiresAt: '2026-12-17T00:00:00.000Z' },
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({ json: { stores: [store(ids.east, 'EAST', '东门店', 'ACTIVE')] } });
    }
    if (path === '/api/v1/staff/inventory') {
      inventoryCalls += 1;
      inventoryAuth.push(auth);
      if (inventoryCalls === 1) {
        return route.fulfill({
          status: 401,
          json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } },
        });
      }
      return route.fulfill({
        json: {
          items: [
            {
              storeId: ids.east,
              skuId: '77777777-7777-4777-8777-777777777777',
              skuName: '可售图书',
              skuCode: 'OK-1',
              onHand: 2,
              reserved: 0,
              rentalReserved: 0,
              available: 2,
              version: 1,
            },
          ],
        },
      });
    }
    return route.fulfill({ status: 404, json: {} });
  });
  await page.goto(STORE_URL);
  await expect(page.getByRole('heading', { name: '胖竹门店工作台' })).toBeVisible();
  expect(await page.evaluate(() => sessionStorage.getItem('staff_session_token'))).toBeNull();
  await page.getByLabel('登录账号').fill('store@example.com');
  await page.getByLabel('密码').fill('secret-password');
  await page.getByRole('button', { name: '进入工作台' }).click();
  await expect(page.getByRole('button', { name: '退出', exact: true })).toBeVisible();
  expect(inventoryAuth[0]).toBe('Bearer expired');
  await page.getByRole('button', { name: '库存', exact: true }).click();
  await expect(page.getByText('可售图书')).toBeVisible();
  expect(inventoryAuth).toContain('Bearer fresh');
  expect(await page.evaluate(() => sessionStorage.getItem('staff_session_token'))).toBe('fresh');
});
