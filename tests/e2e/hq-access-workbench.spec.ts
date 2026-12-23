import { expect, test, type Page } from '@playwright/test';

async function mockStaff(page: Page, permissions: string[]) {
  const requests: string[] = [];
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'session'));
  await page.route('**/api/v1/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    requests.push(path);
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: {
            id: '11111111-1111-4111-8111-111111111111',
            loginIdentifier: 'test.staff',
          },
          permissions,
          dataScopes: [{ type: 'GLOBAL', id: null }],
        },
      });
    }
    if (path === '/api/v1/staff/catalog/products') {
      return route.fulfill({
        json: { offset: 0, limit: 30, hasMore: false, products: [] },
      });
    }
    return route.fulfill({ status: 403, json: { error: { code: 'STAFF_FORBIDDEN' } } });
  });
  return requests;
}

test('a restricted deep link explains the account mismatch without loading catalog data', async ({
  page,
}) => {
  const requests = await mockStaff(page, ['meiping.import.approve']);
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.goto('/#/catalog');
  await expect(page.getByRole('heading', { name: '当前账号没有此功能的权限' })).toBeVisible();
  await expect(page.getByRole('navigation').getByText('图书 / 商品')).toHaveCount(0);
  expect(requests.every((path) => path === '/api/v1/staff/me')).toBe(true);

  await page.getByRole('button', { name: '返回工作台' }).click();
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible();
  await expect(page.getByText(/切换到已授权的账号/)).toBeVisible();
  await expect(page.getByRole('heading', { name: '运营概况' })).toHaveCount(0);
  await expect(page.getByRole('heading', { name: '待处理事项' })).toHaveCount(0);

  await page.goto('/#/catalog');
  await page.getByRole('button', { name: '切换账号' }).click();
  await expect(page.getByRole('button', { name: '登录后台' })).toBeVisible();
});

test('a catalog operator can reach the existing product workspace from the dashboard', async ({
  page,
}) => {
  await mockStaff(page, ['catalog.manage']);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/#/dashboard');
  await expect(page.getByRole('heading', { name: '工作台' })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: '图书 / 商品' }).click();
  await expect(page.getByRole('heading', { name: '图书与商品' })).toBeVisible();
  await expect(
    page.getByRole('navigation').getByRole('button', { name: '图书 / 商品' }),
  ).toHaveAttribute('aria-current', 'page');
});
