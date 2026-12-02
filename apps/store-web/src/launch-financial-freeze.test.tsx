import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { launchFinancialWritesEnabled } from './launch-write-availability';
import { RentalPanel } from './rental-panel';
import { StorePaymentsPanel } from './store-payments-panel';
import { FulfillmentPanel } from './fulfillment-panel';

afterEach(() => vi.unstubAllEnvs());

describe('store production launch financial controls', () => {
  it('disables rental and payment mutation actions in the reviewed production bundle', () => {
    vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', 'true');
    expect(launchFinancialWritesEnabled()).toBe(false);
    const rental = renderToStaticMarkup(
      <RentalPanel token="synthetic" storeId="store" staffAccountId="staff" />,
    );
    const payments = renderToStaticMarkup(
      <StorePaymentsPanel
        token="synthetic"
        storeId="store"
        permissions={['payments.read', 'payments.refund', 'payments.reconcile']}
      />,
    );
    expect(rental).toContain('借出与归还操作暂未开放');
    expect(payments).toContain('退款与对账操作暂未开放');
    const fulfillment = renderToStaticMarkup(
      <FulfillmentPanel token="synthetic" storeId="store" />,
    );
    expect(fulfillment).toContain('自提准备、核销、配送出库和完成操作暂未开放');
    expect(fulfillment).not.toContain('synthetic');
  });

  it('retains staging rental and payment UAT actions', () => {
    vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', 'false');
    expect(launchFinancialWritesEnabled()).toBe(true);
    const rental = renderToStaticMarkup(
      <RentalPanel token="synthetic" storeId="store" staffAccountId="staff" />,
    );
    expect(rental).not.toContain('借出与归还操作暂未开放');
    const fulfillment = renderToStaticMarkup(
      <FulfillmentPanel token="synthetic" storeId="store" />,
    );
    expect(fulfillment).not.toContain('自提准备、核销、配送出库和完成操作暂未开放');
  });

  it.each(['', 'unknown', 'False'])(
    'keeps deferred Store controls closed for an unapproved flag %s',
    (flag) => {
      vi.stubEnv('VITE_PUBLIC_LAUNCH_READ_ONLY', flag);
      expect(launchFinancialWritesEnabled()).toBe(false);
      const rental = renderToStaticMarkup(
        <RentalPanel token="synthetic" storeId="store" staffAccountId="staff" />,
      );
      expect(rental).toContain('借出与归还操作暂未开放');
    },
  );
});
