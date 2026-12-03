import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  staffAdminAccountSchema,
  staffAdminListResponseSchema,
  staffAdminOkSchema,
  staffAdminRoleSchema,
} from '@xiaohai/contracts/staff-admin';
import {
  auditLogs,
  permissions,
  regions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
  stores,
} from '@xiaohai/db';
import { buildApp } from '../src/app.js';
import {
  DrizzleStaffAuthorizationRepository,
  StaffAuthorizationService,
} from '../src/auth/staff-authorization.js';
import { ScryptPasswordHasher } from '../src/auth/password.js';
import { StaffSessionService } from '../src/auth/staff-session.js';
import { ConsumerSessionService } from '../src/auth/session.js';
import { registerStaffAdminRoutes } from '../src/hq/staff-admin-routes.js';
import { StaffAdminService } from '../src/hq/staff-admin-service.js';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const database = owned?.database ?? null;
const suite = owned ? describe : describe.skip;
const sessionSecret = 'm20-staff-admin-integration-secret-at-least-32-characters';
const errorResponseSchema = z.object({ error: z.object({ code: z.string() }) });

suite('M20 Staff administration PostgreSQL integration', () => {
  const sessions = new StaffSessionService(sessionSecret, 300);
  const authorization = new StaffAuthorizationService(
    new DrizzleStaffAuthorizationRepository(database!.db),
    sessions,
  );
  const passwordHasher = new ScryptPasswordHasher();
  const staffAdmin = new StaffAdminService(database!.db, passwordHasher);

  beforeAll(async () => {
    await owned!.start();
  }, 60_000);

  afterAll(async () => {
    await owned?.stop();
  });

  function makeApp() {
    const app = buildApp({ logger: false });
    registerStaffAdminRoutes(app, { staffAdmin, staffAuthorization: authorization });
    return app;
  }

  async function ensurePermission(key: string) {
    const [row] = await database!.db
      .insert(permissions)
      .values({ key, displayName: key })
      .onConflictDoUpdate({ target: permissions.key, set: { displayName: key } })
      .returning({ id: permissions.id });
    return row!.id;
  }

  async function createRole(permissionKeys: string[]) {
    const suffix = randomUUID().slice(0, 8);
    const [role] = await database!.db
      .insert(roles)
      .values({ key: `m20-staff-${suffix}`, displayName: `M20 Staff ${suffix}` })
      .returning({ id: roles.id });
    const permissionIds = await Promise.all(permissionKeys.map(ensurePermission));
    if (permissionIds.length > 0) {
      await database!.db
        .insert(rolePermissions)
        .values(permissionIds.map((permissionId) => ({ roleId: role!.id, permissionId })));
    }
    return role!;
  }

  async function createStaff(
    permissionKeys: string[],
    scope: { type: 'GLOBAL'; id: null } | { type: 'STORE'; id: string } = {
      type: 'GLOBAL',
      id: null,
    },
  ) {
    const suffix = randomUUID().slice(0, 8);
    const [staff] = await database!.db
      .insert(staffAccounts)
      .values({
        loginIdentifier: `m20-staff-${suffix}@example.com`,
        passwordHash: 'test-only-not-a-login-hash',
      })
      .returning({ id: staffAccounts.id });
    const role = await createRole(permissionKeys);
    await database!.db.insert(staffRoles).values({ staffAccountId: staff!.id, roleId: role.id });
    await database!.db.insert(staffDataScopes).values({
      staffAccountId: staff!.id,
      scopeType: scope.type,
      scopeId: scope.id,
    });
    return { id: staff!.id, roleId: role.id, token: sessions.issue(staff!.id).token };
  }

  async function createStore() {
    const suffix = randomUUID().slice(0, 8);
    const [region] = await database!.db
      .insert(regions)
      .values({
        code: `M20-STAFF-R-${suffix}`,
        name: `M20 Staff Region ${suffix}`,
        countryCode: 'CN',
        countryName: 'China',
      })
      .returning({ id: regions.id });
    const [store] = await database!.db
      .insert(stores)
      .values({
        code: `M20-STAFF-S-${suffix}`,
        regionId: region!.id,
        name: `M20 Staff Store ${suffix}`,
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'M20 Staff Test Road',
        latitude: 30.57,
        longitude: 104.06,
      })
      .returning({ id: stores.id });
    return store!.id;
  }

  function bearer(token: string) {
    return { authorization: `Bearer ${token}` };
  }

  function errorCode(response: { json(): unknown }) {
    return errorResponseSchema.parse(response.json()).error.code;
  }

  async function accountUpdatedAt(staffAccountId: string) {
    const [row] = await database!.db
      .select({ updatedAt: staffAccounts.updatedAt })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, staffAccountId))
      .limit(1);
    if (!row) throw new Error('Missing Staff account in integration fixture');
    return row.updatedAt.toISOString();
  }

  it('requires explicit Staff permissions and GLOBAL Data Scope', async () => {
    const app = makeApp();
    const noPermission = await createStaff([]);
    const storeScoped = await createStaff(['staff.read'], {
      type: 'STORE',
      id: randomUUID(),
    });
    const reader = await createStaff(['staff.read']);
    const noManage = await createStaff(['staff.read']);

    expect(
      (await app.inject({ method: 'GET', url: '/api/v1/staff/admin/accounts' })).statusCode,
    ).toBe(401);
    const consumer = new ConsumerSessionService(
      'm22-consumer-isolation-test-secret-at-least-32-characters',
      300,
    ).issue(randomUUID()).token;
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/staff/admin/accounts',
          headers: bearer(consumer),
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/staff/admin/accounts',
          headers: bearer(noPermission.token),
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/staff/admin/accounts',
          headers: {
            ...bearer(storeScoped.token),
            'x-data-scope': 'GLOBAL',
            'x-store-id': randomUUID(),
          },
        })
      ).statusCode,
    ).toBe(403);

    const list = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts?limit=20',
      headers: bearer(reader.token),
    });
    expect(list.statusCode).toBe(200);
    expect(staffAdminListResponseSchema.parse(list.json()).items.length).toBeGreaterThan(0);

    const deniedWrite = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(noManage.token),
      payload: {
        loginIdentifier: `denied-${randomUUID().slice(0, 8)}@example.com`,
        password: 'a-secure-passphrase',
        enabled: true,
      },
    });
    expect(deniedWrite.statusCode).toBe(403);

    await app.close();
  });

  it('creates Staff and resets password without exposing password material', async () => {
    const app = makeApp();
    const actor = await createStaff(['staff.read', 'staff.manage', 'stores.read']);
    const loginIdentifier = `created-${randomUUID().slice(0, 8)}@example.com`;
    const initialPassword = 'initial-secure-passphrase';
    const resetPassword = 'reset-secure-passphrase';

    const createdResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(actor.token),
      payload: { loginIdentifier, password: initialPassword, enabled: true },
    });
    expect(createdResponse.statusCode).toBe(201);
    const rawCreated: unknown = createdResponse.json();
    expect(rawCreated).not.toHaveProperty('passwordHash');
    expect(rawCreated).not.toHaveProperty('password');
    const created = staffAdminAccountSchema.parse(rawCreated);
    expect(created).toMatchObject({ loginIdentifier, enabled: true, roles: [], dataScopes: [] });

    const [stored] = await database!.db
      .select({ passwordHash: staffAccounts.passwordHash })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, created.id))
      .limit(1);
    expect(stored).toBeDefined();
    expect(stored!.passwordHash).not.toBe(initialPassword);
    expect(await passwordHasher.verify(initialPassword, stored!.passwordHash)).toBe(true);

    const preResetToken = sessions.issue(created.id).token;
    await expect(authorization.authenticate(`Bearer ${preResetToken}`)).resolves.toMatchObject({
      staffAccountId: created.id,
    });

    const reset = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/admin/accounts/${created.id}/reset-password`,
      headers: bearer(actor.token),
      payload: { password: resetPassword },
    });
    expect(reset.statusCode).toBe(200);
    expect(staffAdminOkSchema.parse(reset.json())).toEqual({ ok: true });

    const [afterReset] = await database!.db
      .select({ passwordHash: staffAccounts.passwordHash })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, created.id))
      .limit(1);
    expect(afterReset).toBeDefined();
    expect(await passwordHasher.verify(initialPassword, afterReset!.passwordHash)).toBe(false);
    expect(await passwordHasher.verify(resetPassword, afterReset!.passwordHash)).toBe(true);

    await expect(authorization.authenticate(`Bearer ${preResetToken}`)).rejects.toMatchObject({
      code: 'STAFF_AUTHENTICATION_REQUIRED',
      statusCode: 401,
    });

    await app.close();
  });

  it('applies Role and Data Scope revocation on the next request', async () => {
    const app = makeApp();
    const actor = await createStaff(['staff.read', 'staff.manage', 'stores.read']);
    const target = await createStaff(['staff.read']);

    const before = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(target.token),
    });
    expect(before.statusCode).toBe(200);

    const emptyRole = await createRole([]);
    const removedRole = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [emptyRole.id],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(removedRole.statusCode).toBe(200);
    expect(staffAdminAccountSchema.parse(removedRole.json()).roles[0]?.id).toBe(emptyRole.id);

    const afterRoleRevocation = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(target.token),
    });
    expect(afterRoleRevocation.statusCode).toBe(403);

    const restoredRole = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [target.roleId],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(restoredRole.statusCode).toBe(200);

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/v1/staff/admin/accounts',
          headers: bearer(target.token),
        })
      ).statusCode,
    ).toBe(200);

    const storeId = await createStore();
    const rejectedIncompatibleScope = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [{ type: 'STORE', id: storeId }],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(rejectedIncompatibleScope.statusCode).toBe(409);
    expect(errorCode(rejectedIncompatibleScope)).toBe('SCOPE_PERMISSION_CONFLICT');

    const storeRole = await createRole(['stores.read']);
    const assignedStoreRole = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [storeRole.id],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(assignedStoreRole.statusCode).toBe(200);
    const scoped = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [{ type: 'STORE', id: storeId }],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(scoped.statusCode).toBe(200);
    expect(staffAdminAccountSchema.parse(scoped.json()).dataScopes).toEqual([
      { type: 'STORE', id: storeId },
    ]);

    const afterScopeRevocation = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(target.token),
    });
    expect(afterScopeRevocation.statusCode).toBe(403);

    await app.close();
  });

  it('enforces the actor permission ceiling and rejects stale Role or Scope writes', async () => {
    const app = makeApp();
    const actor = await createStaff(['staff.read', 'staff.manage']);
    const target = await createStaff(['staff.read']);
    const higherTarget = await createStaff(['staff.read', 'finance.read']);
    const emptyRole = await createRole([]);
    const financeRole = await createRole(['finance.read']);
    const sharedRole = await createRole(['staff.read']);
    await database!.db
      .insert(staffRoles)
      .values({ staffAccountId: higherTarget.id, roleId: sharedRole.id });
    const financePermissionId = await ensurePermission('finance.read');
    const staffReadPermissionId = await ensurePermission('staff.read');

    const deniedRoleCreate = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/admin/roles',
      headers: bearer(actor.token),
      payload: {
        key: `FINANCE_${randomUUID().slice(0, 8)}`,
        displayName: 'Finance escalation',
        description: null,
        permissionIds: [financePermissionId],
      },
    });
    expect(deniedRoleCreate.statusCode).toBe(403);
    expect(errorCode(deniedRoleCreate)).toBe('DELEGATION_FORBIDDEN');

    const deniedRoleAssignment = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [financeRole.id],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(deniedRoleAssignment.statusCode).toBe(403);
    expect(errorCode(deniedRoleAssignment)).toBe('DELEGATION_FORBIDDEN');

    const deniedHigherAccountMutation = await app.inject({
      method: 'PATCH',
      url: `/api/v1/staff/admin/accounts/${higherTarget.id}/enabled`,
      headers: bearer(actor.token),
      payload: { enabled: false },
    });
    expect(deniedHigherAccountMutation.statusCode).toBe(403);
    expect(errorCode(deniedHigherAccountMutation)).toBe('DELEGATION_FORBIDDEN');

    const [sharedRoleVersion] = await database!.db
      .select({ updatedAt: roles.updatedAt })
      .from(roles)
      .where(eq(roles.id, sharedRole.id))
      .limit(1);
    const deniedIndirectHigherAccountMutation = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/roles/${sharedRole.id}`,
      headers: bearer(actor.token),
      payload: {
        displayName: 'Shared reader',
        description: null,
        permissionIds: [staffReadPermissionId],
        expectedUpdatedAt: sharedRoleVersion!.updatedAt.toISOString(),
      },
    });
    expect(deniedIndirectHigherAccountMutation.statusCode).toBe(403);
    expect(errorCode(deniedIndirectHigherAccountMutation)).toBe('DELEGATION_FORBIDDEN');

    const rolesVersion = await accountUpdatedAt(target.id);
    const firstRoleWrite = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: { roleIds: [emptyRole.id], expectedUpdatedAt: rolesVersion },
    });
    expect(firstRoleWrite.statusCode).toBe(200);
    const staleRoleWrite = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: { roleIds: [target.roleId], expectedUpdatedAt: rolesVersion },
    });
    expect(staleRoleWrite.statusCode).toBe(409);
    expect(errorCode(staleRoleWrite)).toBe('CONFLICT');

    const scopesVersion = await accountUpdatedAt(target.id);
    const firstScopeWrite = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [{ type: 'GLOBAL', id: null }],
        expectedUpdatedAt: scopesVersion,
      },
    });
    expect(firstScopeWrite.statusCode).toBe(200);
    const staleScopeWrite = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [],
        expectedUpdatedAt: scopesVersion,
      },
    });
    expect(staleScopeWrite.statusCode).toBe(409);
    expect(errorCode(staleScopeWrite)).toBe('CONFLICT');

    await app.close();
  });

  it('prevents self-lockout, rejects invalid references, and disables access immediately', async () => {
    const app = makeApp();
    const actor = await createStaff(['staff.read', 'staff.manage']);
    const target = await createStaff(['staff.read']);

    const selfDisable = await app.inject({
      method: 'PATCH',
      url: `/api/v1/staff/admin/accounts/${actor.id}/enabled`,
      headers: bearer(actor.token),
      payload: { enabled: false },
    });
    expect(selfDisable.statusCode).toBe(409);
    expect(errorCode(selfDisable)).toBe('SELF_LOCKOUT');

    const selfRoles = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${actor.id}/roles`,
      headers: bearer(actor.token),
      payload: { roleIds: [], expectedUpdatedAt: await accountUpdatedAt(actor.id) },
    });
    expect(selfRoles.statusCode).toBe(409);
    expect(errorCode(selfRoles)).toBe('SELF_LOCKOUT');

    const selfScopes = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${actor.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: { dataScopes: [], expectedUpdatedAt: await accountUpdatedAt(actor.id) },
    });
    expect(selfScopes.statusCode).toBe(409);
    expect(errorCode(selfScopes)).toBe('SELF_LOCKOUT');

    const invalidRole = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [randomUUID()],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(invalidRole.statusCode).toBe(400);
    expect(errorCode(invalidRole)).toBe('INVALID_REFERENCE');

    const invalidScope = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [{ type: 'STORE', id: randomUUID() }],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(invalidScope.statusCode).toBe(400);
    expect(errorCode(invalidScope)).toBe('INVALID_REFERENCE');

    const disabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/staff/admin/accounts/${target.id}/enabled`,
      headers: bearer(actor.token),
      payload: { enabled: false },
    });
    expect(disabled.statusCode).toBe(200);
    expect(staffAdminAccountSchema.parse(disabled.json()).enabled).toBe(false);

    const afterDisable = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(target.token),
    });
    expect(afterDisable.statusCode).toBe(401);

    const reenabled = await app.inject({
      method: 'PATCH',
      url: `/api/v1/staff/admin/accounts/${target.id}/enabled`,
      headers: bearer(actor.token),
      payload: { enabled: true },
    });
    expect(reenabled.statusCode).toBe(200);
    const afterReenable = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/admin/accounts',
      headers: bearer(target.token),
    });
    expect(afterReenable.statusCode).toBe(401);

    await app.close();
  });

  it('creates and edits roles while preventing scoped HQ privilege assignment in either order', async () => {
    const app = makeApp();
    const actor = await createStaff(['staff.read', 'staff.manage', 'stores.read', 'catalog.edit']);
    const storeId = await createStore();
    const target = await createStaff([], { type: 'STORE', id: storeId });
    const storesReadId = await ensurePermission('stores.read');
    const catalogEditId = await ensurePermission('catalog.edit');
    const staffReadId = await ensurePermission('staff.read');
    const roleKey = `STORE_OPERATOR_${randomUUID().slice(0, 8)}`;

    const createdResponse = await app.inject({
      method: 'POST',
      url: '/api/v1/staff/admin/roles',
      headers: bearer(actor.token),
      payload: {
        key: roleKey,
        displayName: 'Store operator',
        description: 'Scoped daily operations',
        permissionIds: [storesReadId, catalogEditId],
      },
    });
    expect(createdResponse.statusCode).toBe(201);
    const created = staffAdminRoleSchema.parse(createdResponse.json());
    expect(created).toMatchObject({ key: roleKey, displayName: 'Store operator' });
    expect(created.permissions.map((permission) => permission.key).sort()).toEqual([
      'catalog.edit',
      'stores.read',
    ]);

    const assigned = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [created.id],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(assigned.statusCode).toBe(200);

    const incompatibleRole = await createRole(['staff.read']);
    const rejectedRoleFirst = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${target.id}/roles`,
      headers: bearer(actor.token),
      payload: {
        roleIds: [incompatibleRole.id],
        expectedUpdatedAt: await accountUpdatedAt(target.id),
      },
    });
    expect(rejectedRoleFirst.statusCode).toBe(409);
    expect(errorCode(rejectedRoleFirst)).toBe('SCOPE_PERMISSION_CONFLICT');

    const globalTarget = await createStaff(['staff.read']);
    const rejectedScopeSecond = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/accounts/${globalTarget.id}/data-scopes`,
      headers: bearer(actor.token),
      payload: {
        dataScopes: [{ type: 'STORE', id: storeId }],
        expectedUpdatedAt: await accountUpdatedAt(globalTarget.id),
      },
    });
    expect(rejectedScopeSecond.statusCode).toBe(409);
    expect(errorCode(rejectedScopeSecond)).toBe('SCOPE_PERMISSION_CONFLICT');

    const rejectedRoleEdit = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/roles/${created.id}`,
      headers: bearer(actor.token),
      payload: {
        displayName: 'Unsafe operator',
        description: null,
        permissionIds: [storesReadId, staffReadId],
        expectedUpdatedAt: created.updatedAt,
      },
    });
    expect(rejectedRoleEdit.statusCode).toBe(409);
    expect(errorCode(rejectedRoleEdit)).toBe('SCOPE_PERMISSION_CONFLICT');

    const updatedResponse = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/roles/${created.id}`,
      headers: bearer(actor.token),
      payload: {
        displayName: 'Store catalog operator',
        description: null,
        permissionIds: [catalogEditId],
        expectedUpdatedAt: created.updatedAt,
      },
    });
    expect(updatedResponse.statusCode).toBe(200);
    expect(staffAdminRoleSchema.parse(updatedResponse.json())).toMatchObject({
      id: created.id,
      displayName: 'Store catalog operator',
      description: null,
    });

    const staleRoleEdit = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/roles/${created.id}`,
      headers: bearer(actor.token),
      payload: {
        displayName: 'Stale overwrite',
        description: null,
        permissionIds: [catalogEditId],
        expectedUpdatedAt: '2000-01-01T00:00:00.000Z',
      },
    });
    expect(staleRoleEdit.statusCode).toBe(409);
    expect(errorCode(staleRoleEdit)).toBe('CONFLICT');

    const [actorRole] = await database!.db
      .select({ updatedAt: roles.updatedAt })
      .from(roles)
      .where(eq(roles.id, actor.roleId))
      .limit(1);
    expect(actorRole).toBeDefined();
    const selfRoleEdit = await app.inject({
      method: 'PUT',
      url: `/api/v1/staff/admin/roles/${actor.roleId}`,
      headers: bearer(actor.token),
      payload: {
        displayName: 'Cannot edit own role',
        description: null,
        permissionIds: [staffReadId],
        expectedUpdatedAt: actorRole!.updatedAt.toISOString(),
      },
    });
    expect(selfRoleEdit.statusCode).toBe(409);
    expect(errorCode(selfRoleEdit)).toBe('SELF_LOCKOUT');

    const roleAuditRows = await database!.db
      .select({ actionKey: auditLogs.actionKey, resourceId: auditLogs.resourceId })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, created.id));
    expect(roleAuditRows.map((row) => row.actionKey).sort()).toEqual([
      'staff.role.create',
      'staff.role.update',
    ]);

    await app.close();
  });

  it('rechecks enabled, GLOBAL and staff.manage after the RBAC transaction lock', async () => {
    async function commitWhileMutationWaits(
      change: (
        tx: Parameters<Parameters<NonNullable<typeof database>['db']['transaction']>[0]>[0],
      ) => Promise<void>,
      mutation: () => Promise<unknown>,
    ) {
      let changed!: () => void;
      let release!: () => void;
      const changedPromise = new Promise<void>((resolve) => (changed = resolve));
      const releasePromise = new Promise<void>((resolve) => (release = resolve));
      const blocker = database!.db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtext('xiaohai.staff-rbac-admin'))`);
        await change(tx);
        changed();
        await releasePromise;
      });
      await changedPromise;
      const pendingMutation = mutation();
      await Promise.resolve();
      release();
      await blocker;
      await expect(pendingMutation).rejects.toMatchObject({ code: 'DELEGATION_FORBIDDEN' });
    }

    const target = await createStaff(['staff.read']);

    const disabledActor = await createStaff(['staff.read', 'staff.manage']);
    await commitWhileMutationWaits(
      async (tx) => {
        await tx
          .update(staffAccounts)
          .set({ enabled: false })
          .where(eq(staffAccounts.id, disabledActor.id));
      },
      () =>
        staffAdmin.setEnabled(target.id, false, {
          actorStaffAccountId: disabledActor.id,
          requestId: randomUUID(),
        }),
    );

    const unscopedActor = await createStaff(['staff.read', 'staff.manage']);
    await commitWhileMutationWaits(
      async (tx) => {
        await tx
          .delete(staffDataScopes)
          .where(eq(staffDataScopes.staffAccountId, unscopedActor.id));
      },
      () =>
        staffAdmin.resetPassword(target.id, 'must-not-be-written', {
          actorStaffAccountId: unscopedActor.id,
          requestId: randomUUID(),
        }),
    );

    const revokedActor = await createStaff(['staff.read', 'staff.manage']);
    await commitWhileMutationWaits(
      async (tx) => {
        await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, revokedActor.roleId));
      },
      () =>
        staffAdmin.createRole(
          {
            key: `MUST_NOT_EXIST_${randomUUID().slice(0, 8)}`,
            displayName: 'Must not exist',
            description: null,
            permissionIds: [],
          },
          { actorStaffAccountId: revokedActor.id, requestId: randomUUID() },
        ),
    );

    const [unchangedTarget] = await database!.db
      .select({ enabled: staffAccounts.enabled })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, target.id));
    expect(unchangedTarget?.enabled).toBe(true);
    const unauthorizedAudits = await database!.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, target.id));
    expect(unauthorizedAudits).toHaveLength(0);
    const forbiddenRole = await database!.db
      .select()
      .from(roles)
      .where(eq(roles.displayName, 'Must not exist'));
    expect(forbiddenRole).toHaveLength(0);
  });
});
