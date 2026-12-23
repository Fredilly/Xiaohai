import { describe, expect, it } from 'vitest';
import { resolveStoreRoute } from './store-route';

describe('Store Web route permission feedback', () => {
  it('returns to the dashboard and identifies a known route denied by RBAC', () => {
    const route = resolveStoreRoute('orders', ['stores.read', 'inventory.read']);

    expect(route.current).toBe('dashboard');
    expect(route.module.key).toBe('dashboard');
    expect(route.deniedModule?.label).toBe('订单 / 自提 / 配送');
  });

  it('does not misreport an unknown hash as a permission denial', () => {
    const route = resolveStoreRoute('not-a-real-module', ['stores.read']);

    expect(route.current).toBe('dashboard');
    expect(route.deniedModule).toBeNull();
  });

  it('denies a catalog route that lacks the inventory read permission', () => {
    const route = resolveStoreRoute('catalog', ['stores.read', 'catalog.edit']);

    expect(route.current).toBe('dashboard');
    expect(route.deniedModule?.key).toBe('catalog');
    expect(route.visibleModules.map((item) => item.key)).not.toContain('catalog');
  });

  it('opens authorized catalog routes without a denial message', () => {
    const route = resolveStoreRoute('catalog', ['stores.read', 'catalog.edit', 'inventory.read']);

    expect(route.current).toBe('catalog');
    expect(route.module.key).toBe('catalog');
    expect(route.deniedModule).toBeNull();
  });
});
