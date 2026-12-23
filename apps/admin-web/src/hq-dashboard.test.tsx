import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StaffMeResponse } from '@xiaohai/contracts';
import { HqDashboard } from './hq-dashboard';
import { visibleAdminModules } from './mock-data';

function renderDashboard(permissions: string[]) {
  const me: StaffMeResponse = {
    permissions,
    dataScopes: [],
    staff: {
      id: '11111111-1111-4111-8111-111111111111',
      loginIdentifier: 'test.staff',
    },
  };
  return renderToStaticMarkup(
    <HqDashboard token="synthetic" me={me} modules={visibleAdminModules(permissions)} />,
  );
}

describe('HQ dashboard authorized presentation', () => {
  it('shows the store-only account its store metric and actual work entries', () => {
    const html = renderDashboard(['stores.read']);
    expect(html).toContain('可见门店');
    expect(html).toContain('组织 / 门店');
    expect(html).toContain('请联系管理员确认账号权限');
    expect(html).not.toContain('待处理事项');
    expect(html).not.toContain('可用库存');
    expect(html).not.toContain('进行中租借');
    expect(html).not.toContain('图书 / 商品');
  });

  it('keeps catalog access visible without implying unavailable metrics are empty', () => {
    const html = renderDashboard(['catalog.manage']);
    expect(html).toContain('当前账号没有运营数据查看权限');
    expect(html).toContain('图书 / 商品');
    expect(html).not.toContain('运营概况');
    expect(html).not.toContain('待处理事项');
    expect(html).not.toContain('暂无可用数据');
  });

  it('retains the inventory, rental and fulfillment metrics for authorized accounts', () => {
    const html = renderDashboard([
      'stores.read',
      'inventory.read',
      'rental.read',
      'fulfillment.read',
      'catalog.manage',
    ]);
    expect(html).toContain('可见门店');
    expect(html).toContain('可用库存');
    expect(html).toContain('进行中租借');
    expect(html).toContain('待处理履约');
    expect(html).toContain('逾期租借');
    expect(html).toContain('图书 / 商品');
  });
});
