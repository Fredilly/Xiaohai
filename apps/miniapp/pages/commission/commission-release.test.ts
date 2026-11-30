import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createWithdrawal: vi.fn() }));
vi.mock('../../config', () => ({ isPublicTransactionEnabled: () => false }));
vi.mock('../../services/commission', () => ({ createWithdrawal: mocks.createWithdrawal }));
vi.mock('../../services/consumer-session', () => ({
  consumerToken: () => 'test-token',
  storedConsumerId: () => '11111111-1111-4111-8111-111111111111',
}));

type PageDefinition = {
  data: { withdrawalEnabled: boolean; error: string };
  setData(changes: Record<string, unknown>): void;
  withdraw(): Promise<void>;
};
let registered: PageDefinition;

beforeAll(async () => {
  vi.stubGlobal('Page', (page: PageDefinition) => {
    registered = page;
  });
  await import('./commission');
});

describe('release commission withdrawal visibility', () => {
  it('hides the application form while retaining read-only history', () => {
    const template = readFileSync(new URL('./commission.wxml', import.meta.url), 'utf8');
    expect(registered.data.withdrawalEnabled).toBe(false);
    expect(template).toContain('wx:if="{{withdrawalEnabled}}"');
    expect(template).toContain('首发正式版暂不开放提现申请');
    expect(template).toContain('提现记录');
  });

  it('refuses a direct submit event before a withdrawal request', async () => {
    const page = {
      ...registered,
      data: { ...registered.data },
      setData(changes: Record<string, unknown>) {
        Object.assign(this.data, changes);
      },
    };
    await page.withdraw();
    expect(page.data.error).toContain('暂不开放提现申请');
    expect(mocks.createWithdrawal).not.toHaveBeenCalled();
  });
});
