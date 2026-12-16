import { expect, test } from '@playwright/test';

const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  region: '44444444-4444-4444-8444-444444444444',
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
      return route.fulfill({ status: 401, json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } } });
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
      return route.fulfill({ status: 401, json: { error: { code: 'STAFF_AUTHENTICATION_REQUIRED' } } });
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
          permissions: ['inventory.read'],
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
          permissions: ['inventory.read'],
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
