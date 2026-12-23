import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { StaffMeResponse } from '@xiaohai/contracts';
import { HqDashboard } from './hq-dashboard';
import { resolveAdminRoute, visibleAdminModules } from './mock-data';

function renderDashboard(permissions: string[]) {
  const me = {
    permissions,
    dataScopes: [],
    staff: { loginIdentifier: 'test.staff' },
  } as unknown as StaffMeResponse;
  return renderToStaticMarkup(
    <HqDashboard token="synthetic" me={me} modules={visibleAdminModules(permissions)} />,
  );
}

describe('HQ access and dashboard navigation', () => {
  it('shows approver-only functions with account-switch guidance instead of empty metrics', () => {
    const html = renderDashboard(['meiping.import.approve']);
    expect(html).toContain('美萍导入预检查');
    expect(html).toContain('切换到已授权的账号');
    expect(html).not.toContain('图书 / 商品');
    expect(html).not.toContain('待处理事项');
    expect(html).not.toContain('运营概况');
    expect(html).not.toContain('可用库存');
  });

  it('shows only permitted dashboard counts and navigation', () => {
    const html = renderDashboard(['stores.read', 'catalog.manage', 'inventory.read']);
    expect(html).toContain('图书 / 商品');
    expect(html).toContain('可见门店');
    expect(html).toContain('可用库存');
    expect(html).not.toContain('逾期租借');
    expect(html).not.toContain('进行中租借');
    expect(html).not.toContain('待处理履约');
  });

  it('distinguishes allowed routes from denied and unknown deep links', () => {
    const modules = visibleAdminModules(['meiping.import.approve', 'stores.read']);
    expect(resolveAdminRoute(modules, 'dashboard').kind).toBe('allowed');
    expect(resolveAdminRoute(modules, 'meiping').kind).toBe('allowed');
    expect(resolveAdminRoute(modules, 'stores').kind).toBe('allowed');
    expect(resolveAdminRoute(modules, 'catalog').kind).toBe('denied');
    expect(resolveAdminRoute(modules, 'not-a-module').kind).toBe('unknown');
  });
});
