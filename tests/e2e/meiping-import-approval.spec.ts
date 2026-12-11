import { expect, test, type Page } from '@playwright/test';

const ids = {
  staff: '11111111-1111-4111-8111-111111111111',
  east: '22222222-2222-4222-8222-222222222222',
  south: '33333333-3333-4333-8333-333333333333',
  region: '44444444-4444-4444-8444-444444444444',
  session: '55555555-5555-4555-8555-555555555555',
  batch: '66666666-6666-4666-8666-666666666666',
};
const checksum = 'a'.repeat(64);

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

const batch = (overrides: Record<string, unknown> = {}) => ({
  id: ids.batch,
  reviewSessionId: ids.session,
  storeId: ids.east,
  sourceChecksum: checksum,
  status: 'PREVIEW',
  plan: {
    storeId: ids.east,
    sourceChecksum: checksum,
    totalRows: 1,
    includedRows: 1,
    excludedRows: 0,
    conflicts: [],
    rows: [],
  },
  result: null,
  approvedByStaffAccountId: null,
  canExecute: false,
  ...overrides,
});

const pageData = (storeId: string) => ({
  sessionId: ids.session,
  storeId,
  sourceChecksum: checksum,
  status: 'DRAFT',
  approved: false,
  catalogOrInventoryWritten: false,
  totalRows: 1,
  offset: 0,
  limit: 25,
  items: [],
});

async function setup(
  page: Page,
  permissions: string[],
  options: {
    onBatchGet?: (count: number) => Promise<Record<string, unknown>>;
    onExecute?: () => Promise<Record<string, unknown>>;
    onApprove?: () => Promise<void>;
  } = {},
) {
  let batchGets = 0;
  await page.addInitScript(() => sessionStorage.setItem('staff_session_token', 'e2e-session'));
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname;
    const method = route.request().method();
    const storeId = url.searchParams.get('storeId') ?? '';
    if (path === '/api/v1/staff/me') {
      return route.fulfill({
        json: {
          staff: { id: ids.staff, loginIdentifier: 'hq@example.com' },
          permissions,
          dataScopes: [{ type: 'STORE', id: ids.east }],
        },
      });
    }
    if (path === '/api/v1/staff/stores') {
      return route.fulfill({
        json: { stores: [store(ids.east, 'EAST', '东门店'), store(ids.south, 'SOUTH', '南门店')] },
      });
    }
    if (path === '/api/v1/staff/migrations/meiping/review-sessions' && method === 'GET') {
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
              sourceChecksum: checksum,
              totalRows: 1,
              savedDecisions: 0,
              createdAt: '2026-12-11T00:00:00.000Z',
              approved: false,
              catalogOrInventoryWritten: false,
            },
          ],
        },
      });
    }
    if (
      path === `/api/v1/staff/migrations/meiping/review-sessions/${ids.session}` &&
      method === 'GET'
    ) {
      return route.fulfill({ json: pageData(storeId) });
    }
    if (path === `/api/v1/staff/migrations/meiping/import-batches/${ids.batch}` && method === 'GET') {
      batchGets += 1;
      const body = options.onBatchGet ? await options.onBatchGet(batchGets) : batch();
      return route.fulfill({ json: body });
    }
    if (path.endsWith('/approve') && method === 'POST') {
      if (options.onApprove) await options.onApprove();
      return route.fulfill({ json: { batchId: ids.batch, status: 'APPROVED', approved: true } });
    }
    if (path.endsWith('/execute') && method === 'POST') {
      if (options.onExecute) await options.onExecute();
      return route.fulfill({ json: { batchId: ids.batch, status: 'SUCCEEDED', result: {} } });
    }
    return route.fulfill({ status: 404, json: { error: { code: 'NOT_FOUND' } } });
  });
  await page.goto('/#/meiping');
  await page.getByLabel('授权门店').selectOption(ids.east);
  await page.getByRole('button', { name: '继续审核' }).click();
  await expect(page.getByRole('heading', { name: '导入预览与对账' })).toBeVisible();
}

async function loadBatch(page: Page) {
  await page.getByLabel('已有批次 UUID').fill(ids.batch);
  await page.getByRole('button', { name: '载入已有批次' }).click();
}

test('approve-only identity loads a batch and does not claim an unconfirmed approval', async ({
  page,
}) => {
  await setup(page, ['stores.read', 'meiping.correction.review', 'meiping.import.approve'], {
    onBatchGet: async () => batch({ status: 'PREVIEW' }),
  });
  await loadBatch(page);
  await expect(page.getByText(/已载入批次/)).toBeVisible();
  await page.getByRole('button', { name: '记录独立最终批准' }).click();
  await expect(page.getByText(/批准结果待确认/)).toBeVisible();
  await expect(page.getByText(/已确认服务器批准记录/)).toHaveCount(0);
});

test('a stale batch response after switching store does not pollute the new page', async ({
  page,
}) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await setup(page, ['stores.read', 'meiping.correction.review', 'meiping.import.approve'], {
    onBatchGet: async () => {
      await gate;
      return batch();
    },
  });
  await loadBatch(page);
  await page.getByLabel('授权门店').selectOption(ids.south);
  await expect(page.getByRole('button', { name: '继续审核' })).toBeVisible();
  await page.getByRole('button', { name: '继续审核' }).click();
  release();
  await expect(page.getByText(/待查询批次/)).toHaveCount(0);
  await expect(page.getByRole('button', { name: '载入已有批次' })).toBeEnabled();
});

test('execute is not offered when the server execution switch is off', async ({ page }) => {
  await setup(
    page,
    ['stores.read', 'meiping.correction.review', 'meiping.import.execute'],
    { onBatchGet: async () => batch({ status: 'APPROVED', canExecute: false }) },
  );
  await loadBatch(page);
  await expect(page.getByText(/批次状态/)).toBeVisible();
  await expect(page.getByRole('button', { name: '执行隔离导入' })).toHaveCount(0);
});

test('execute success reads back the SUCCEEDED terminal state', async ({ page }) => {
  await setup(
    page,
    ['stores.read', 'meiping.correction.review', 'meiping.import.execute'],
    {
      onBatchGet: async (count) =>
        count <= 2
          ? batch({ status: 'APPROVED', canExecute: true })
          : batch({ status: 'SUCCEEDED', canExecute: true }),
    },
  );
  await loadBatch(page);
  await page.getByRole('button', { name: '执行隔离导入' }).click();
  await expect(page.getByText(/终态 SUCCEEDED/)).toBeVisible();
});

test('two independent identities load the same batch', async ({ browser }) => {
  const contexts = await Promise.all([browser.newContext(), browser.newContext()]);
  const pages = await Promise.all(contexts.map((context) => context.newPage()));
  await setup(pages[0]!, ['stores.read', 'meiping.correction.review', 'meiping.import.approve']);
  await setup(pages[1]!, ['stores.read', 'meiping.correction.review', 'meiping.import.execute']);
  await Promise.all(pages.map((page) => loadBatch(page)));
  for (const page of pages) await expect(page.getByText(/已载入批次/)).toBeVisible();
  await Promise.all(contexts.map((context) => context.close()));
});
