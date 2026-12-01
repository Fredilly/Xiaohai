import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { launchFinancialWritesEnabled } from './launch-write-availability';
import { CommissionManager } from './commission-manager';
import { PaymentsManager } from './payments-manager';

afterEach(() => vi.unstubAllEnvs());

describe('HQ production launch financial controls', () => {
  it('hides commission creation, financial review and refund controls in release', () => {
    vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', 'true');
    expect(launchFinancialWritesEnabled()).toBe(false);
    const commissions = renderToStaticMarkup(<CommissionManager token="synthetic" />);
    const payments = renderToStaticMarkup(<PaymentsManager token="synthetic" />);
    expect(commissions).toContain('提现审核和结算暂未开放');
    expect(commissions).not.toContain('创建草稿');
    expect(payments).toContain('退款与对账操作暂未开放');
  });

  it('does not suppress staging commission UAT forms', () => {
    vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', 'false');
    expect(launchFinancialWritesEnabled()).toBe(true);
    const commissions = renderToStaticMarkup(<CommissionManager token="synthetic" />);
    expect(commissions).toContain('创建草稿');
  });

  it.each(['', 'unknown', 'False'])(
    'keeps deferred HQ controls closed for an unapproved flag %s',
    (flag) => {
      vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', flag);
      expect(launchFinancialWritesEnabled()).toBe(false);
      const commissions = renderToStaticMarkup(<CommissionManager token="synthetic" />);
      expect(commissions).not.toContain('创建草稿');
    },
  );
});
