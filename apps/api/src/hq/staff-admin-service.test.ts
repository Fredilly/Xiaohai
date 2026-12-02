import { describe, expect, it } from 'vitest';
import {
  assertPermissionCeiling,
  assertStaffScopePermissionCompatibility,
  StaffAdminError,
} from './staff-admin-service.js';

describe('Staff role and data-scope compatibility', () => {
  it('allows explicit daily operations permissions for a store-scoped account', () => {
    expect(() =>
      assertStaffScopePermissionCompatibility(
        ['STORE'],
        ['stores.read', 'catalog.edit', 'inventory.read', 'inventory.adjust'],
      ),
    ).not.toThrow();
  });

  it.each(['staff.manage', 'catalog.manage', 'finance.read', 'unknown.future.permission'])(
    'fails closed when a scoped account receives %s',
    (permission) => {
      expect(() =>
        assertStaffScopePermissionCompatibility(['STORE'], ['stores.read', permission]),
      ).toThrow(new StaffAdminError('SCOPE_PERMISSION_CONFLICT'));
    },
  );

  it('allows HQ permissions only with an empty or exclusively GLOBAL scope', () => {
    expect(() =>
      assertStaffScopePermissionCompatibility(['GLOBAL'], ['staff.manage', 'finance.read']),
    ).not.toThrow();
    expect(() => assertStaffScopePermissionCompatibility([], ['staff.manage'])).not.toThrow();
    expect(() =>
      assertStaffScopePermissionCompatibility(['GLOBAL', 'STORE'], ['staff.manage']),
    ).toThrow(new StaffAdminError('SCOPE_PERMISSION_CONFLICT'));
  });
});

describe('Staff authorization delegation ceiling', () => {
  it('permits only a subset of the acting Staff permissions', () => {
    expect(() =>
      assertPermissionCeiling(['staff.read'], ['staff.read', 'staff.manage']),
    ).not.toThrow();
    expect(() =>
      assertPermissionCeiling(['staff.read', 'finance.read'], ['staff.read', 'staff.manage']),
    ).toThrow(new StaffAdminError('DELEGATION_FORBIDDEN'));
  });
});
