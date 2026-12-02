import { describe, expect, it } from 'vitest';
import {
  staffAdminAccountSchema,
  staffAdminCreateAccountSchema,
  staffAdminCreateRoleSchema,
  staffAdminListQuerySchema,
  staffAdminReplaceDataScopesSchema,
  staffAdminReplaceRolesSchema,
  staffAdminRolesResponseSchema,
  staffAdminUpdateRoleSchema,
} from './staff-admin.js';

describe('M20 Staff admin contracts', () => {
  it('parses bounded Staff filters and rejects unknown query fields', () => {
    expect(staffAdminListQuerySchema.parse({ enabled: 'true', limit: '20' })).toEqual({
      enabled: true,
      limit: 20,
    });
    expect(staffAdminListQuerySchema.safeParse({ limit: 201 }).success).toBe(false);
    expect(staffAdminListQuerySchema.safeParse({ serverControlled: true }).success).toBe(false);
  });

  it('keeps password material outside Staff and role responses', () => {
    const account = staffAdminAccountSchema.parse({
      id: '11111111-1111-4111-8111-111111111111',
      loginIdentifier: 'hq@example.com',
      enabled: true,
      roles: [],
      dataScopes: [{ type: 'GLOBAL', id: null }],
      lastLoginAt: null,
      createdAt: '2026-09-19T00:00:00.000Z',
      updatedAt: '2026-09-19T00:00:00.000Z',
    });
    expect(account).not.toHaveProperty('passwordHash');

    expect(
      staffAdminRolesResponseSchema.parse({
        items: [
          {
            id: '22222222-2222-4222-8222-222222222222',
            key: 'hq-reader',
            displayName: 'HQ Reader',
            description: null,
            permissions: [],
            createdAt: '2026-09-19T00:00:00.000Z',
            updatedAt: '2026-09-19T00:00:00.000Z',
          },
        ],
      }).items,
    ).toHaveLength(1);
  });

  it('validates Staff creation and bounded RBAC replacement payloads', () => {
    expect(
      staffAdminCreateAccountSchema.parse({
        loginIdentifier: ' ops@example.com ',
        password: 'a-secure-passphrase',
      }),
    ).toMatchObject({ loginIdentifier: 'ops@example.com', enabled: true });
    expect(
      staffAdminCreateAccountSchema.safeParse({
        loginIdentifier: 'ops@example.com',
        password: 'short',
      }).success,
    ).toBe(false);

    const roleId = '33333333-3333-4333-8333-333333333333';
    const expectedUpdatedAt = '2026-09-19T00:00:00.000Z';
    expect(staffAdminReplaceRolesSchema.parse({ roleIds: [roleId], expectedUpdatedAt })).toEqual({
      roleIds: [roleId],
      expectedUpdatedAt,
    });
    expect(
      staffAdminReplaceRolesSchema.safeParse({
        roleIds: [roleId, roleId],
        expectedUpdatedAt,
      }).success,
    ).toBe(false);
    expect(staffAdminReplaceRolesSchema.safeParse({ roleIds: [roleId] }).success).toBe(false);
  });

  it('validates role creation and permission replacement payloads', () => {
    const permissionId = '55555555-5555-4555-8555-555555555555';
    expect(
      staffAdminCreateRoleSchema.parse({
        key: ' STORE_OPERATOR ',
        displayName: ' 门店经营岗 ',
        permissionIds: [permissionId],
      }),
    ).toEqual({
      key: 'STORE_OPERATOR',
      displayName: '门店经营岗',
      description: null,
      permissionIds: [permissionId],
    });
    expect(
      staffAdminCreateRoleSchema.safeParse({
        key: 'invalid role',
        displayName: 'Invalid',
        permissionIds: [],
      }).success,
    ).toBe(false);
    expect(
      staffAdminUpdateRoleSchema.safeParse({
        displayName: 'Duplicate',
        description: null,
        permissionIds: [permissionId, permissionId],
        expectedUpdatedAt: '2026-09-19T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });

  it('enforces valid and non-ambiguous Data Scope replacement', () => {
    const storeId = '44444444-4444-4444-8444-444444444444';
    expect(
      staffAdminReplaceDataScopesSchema.parse({
        dataScopes: [{ type: 'STORE', id: storeId }],
        expectedUpdatedAt: '2026-09-19T00:00:00.000Z',
      }),
    ).toEqual({
      dataScopes: [{ type: 'STORE', id: storeId }],
      expectedUpdatedAt: '2026-09-19T00:00:00.000Z',
    });

    expect(
      staffAdminReplaceDataScopesSchema.safeParse({
        dataScopes: [{ type: 'STORE', id: null }],
        expectedUpdatedAt: '2026-09-19T00:00:00.000Z',
      }).success,
    ).toBe(false);
    expect(
      staffAdminReplaceDataScopesSchema.safeParse({
        dataScopes: [
          { type: 'GLOBAL', id: null },
          { type: 'STORE', id: storeId },
        ],
        expectedUpdatedAt: '2026-09-19T00:00:00.000Z',
      }).success,
    ).toBe(false);
  });
});
