import { and, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import type {
  StaffAdminCreateAccount,
  StaffAdminCreateRole,
  StaffAdminListQuery,
  StaffAdminReplaceDataScopes,
  StaffAdminReplaceRoles,
  StaffAdminUpdateRole,
} from '@xiaohai/contracts/staff-admin';
import {
  auditLogs,
  franchisees,
  permissions,
  regions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
  stores,
  type createDatabase,
} from '@xiaohai/db';
import { staffDataScopeTypes, type StaffDataScopeType } from '../auth/staff-authorization.js';
import type { PasswordHasher } from '../auth/password.js';

type Database = ReturnType<typeof createDatabase>['db'];

type StaffRow = {
  id: string;
  loginIdentifier: string;
  enabled: boolean;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

export type StaffAdminAuditContext = {
  actorStaffAccountId: string;
  requestId: string;
};

export class StaffAdminError extends Error {
  constructor(
    readonly code:
      | 'NOT_FOUND'
      | 'CONFLICT'
      | 'INVALID_REFERENCE'
      | 'SELF_LOCKOUT'
      | 'SCOPE_PERMISSION_CONFLICT'
      | 'DELEGATION_FORBIDDEN',
  ) {
    super(code);
  }
}

// Explicit permissions designed for non-GLOBAL operation. Unknown or HQ-only
// permissions fail closed. Keeping the policy here makes both assignment orders
// safe: a scoped account cannot receive HQ access, and an HQ role cannot later
// be paired with STORE/REGION/FRANCHISEE scope.
export const STORE_SCOPED_STAFF_PERMISSION_KEYS = new Set([
  'catalog.correction.review',
  'catalog.edit',
  'delivery.dispatch',
  'delivery.manage',
  'food.lot.disposition',
  'food.lot.receive',
  'fulfillment.pickup',
  'fulfillment.read',
  'inventory.adjust',
  'inventory.issue',
  'inventory.read',
  'inventory.receive',
  'inventory.stocktake',
  'inventory.transfer',
  'meiping.correction.review',
  'meiping.import.approve',
  'meiping.import.execute',
  'meiping.import.preview',
  'procurement.manage',
  'rental.checkout',
  'rental.manage',
  'rental.read',
  'rental.return',
  'stores.read',
]);

export class StaffAdminService {
  constructor(
    private readonly db: Database,
    private readonly passwordHasher: PasswordHasher,
  ) {}

  async listStaff(input: StaffAdminListQuery) {
    const rows = await this.db
      .select({
        id: staffAccounts.id,
        loginIdentifier: staffAccounts.loginIdentifier,
        enabled: staffAccounts.enabled,
        lastLoginAt: staffAccounts.lastLoginAt,
        createdAt: staffAccounts.createdAt,
        updatedAt: staffAccounts.updatedAt,
      })
      .from(staffAccounts)
      .where(
        and(
          input.q ? ilike(staffAccounts.loginIdentifier, `%${input.q}%`) : undefined,
          input.enabled === undefined ? undefined : eq(staffAccounts.enabled, input.enabled),
        ),
      )
      .orderBy(desc(staffAccounts.createdAt))
      .limit(input.limit);

    return { items: await this.enrichStaff(rows) };
  }

  async getStaff(id: string) {
    const [row] = await this.db
      .select({
        id: staffAccounts.id,
        loginIdentifier: staffAccounts.loginIdentifier,
        enabled: staffAccounts.enabled,
        lastLoginAt: staffAccounts.lastLoginAt,
        createdAt: staffAccounts.createdAt,
        updatedAt: staffAccounts.updatedAt,
      })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, id))
      .limit(1);
    if (!row) throw new StaffAdminError('NOT_FOUND');
    return (await this.enrichStaff([row]))[0]!;
  }

  async createStaff(input: StaffAdminCreateAccount, audit: StaffAdminAuditContext) {
    const now = new Date();
    const passwordHash = await this.passwordHasher.hash(input.password);
    const createdId = await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      const [created] = await tx
        .insert(staffAccounts)
        .values({
          loginIdentifier: input.loginIdentifier,
          passwordHash,
          enabled: input.enabled,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: staffAccounts.loginIdentifier })
        .returning({ id: staffAccounts.id });
      if (!created) throw new StaffAdminError('CONFLICT');

      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.account.create',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: created.id,
        requestId: audit.requestId,
        metadata: { enabled: input.enabled },
      });

      return created.id;
    });

    return this.getStaff(createdId);
  }

  async setEnabled(id: string, enabled: boolean, audit: StaffAdminAuditContext) {
    if (id === audit.actorStaffAccountId && !enabled) throw new StaffAdminError('SELF_LOCKOUT');

    await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      await assertCanManageStaff(tx, id, audit.actorStaffAccountId);
      const [updated] = await tx
        .update(staffAccounts)
        .set({
          enabled,
          // Rotate the authorization generation on every state transition so a
          // token issued before disable cannot become valid again after re-enable.
          sessionVersion: sql`${staffAccounts.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(staffAccounts.id, id))
        .returning({ id: staffAccounts.id });
      if (!updated) throw new StaffAdminError('NOT_FOUND');

      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.account.set_enabled',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: id,
        requestId: audit.requestId,
        metadata: { enabled },
      });
    });

    return this.getStaff(id);
  }

  async resetPassword(id: string, password: string, audit: StaffAdminAuditContext) {
    const passwordHash = await this.passwordHasher.hash(password);

    await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      await assertCanManageStaff(tx, id, audit.actorStaffAccountId);
      const [updated] = await tx
        .update(staffAccounts)
        .set({
          passwordHash,
          sessionVersion: sql`${staffAccounts.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(eq(staffAccounts.id, id))
        .returning({ id: staffAccounts.id });
      if (!updated) throw new StaffAdminError('NOT_FOUND');

      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.account.reset_password',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: id,
        requestId: audit.requestId,
        metadata: {},
      });
    });

    return { ok: true as const };
  }

  async replaceRoles(id: string, input: StaffAdminReplaceRoles, audit: StaffAdminAuditContext) {
    if (id === audit.actorStaffAccountId) throw new StaffAdminError('SELF_LOCKOUT');

    await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      const [target] = await tx
        .select({ id: staffAccounts.id, updatedAt: staffAccounts.updatedAt })
        .from(staffAccounts)
        .where(eq(staffAccounts.id, id))
        .limit(1);
      if (!target) throw new StaffAdminError('NOT_FOUND');
      if (target.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw new StaffAdminError('CONFLICT');
      }
      await assertCanManageStaff(tx, id, audit.actorStaffAccountId);
      await ensureRoleReferences(tx, input.roleIds);
      const scopeRows = await tx
        .select({ type: staffDataScopes.scopeType })
        .from(staffDataScopes)
        .where(eq(staffDataScopes.staffAccountId, id));
      const permissionRows = input.roleIds.length
        ? await tx
            .select({ key: permissions.key })
            .from(rolePermissions)
            .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
            .where(inArray(rolePermissions.roleId, input.roleIds))
        : [];
      assertPermissionCeiling(
        permissionRows.map((permission) => permission.key),
        await loadStaffPermissionKeys(tx, audit.actorStaffAccountId),
      );
      assertStaffScopePermissionCompatibility(
        scopeRows.map((scope) => scope.type),
        permissionRows.map((permission) => permission.key),
      );
      await tx.delete(staffRoles).where(eq(staffRoles.staffAccountId, id));
      if (input.roleIds.length > 0) {
        await tx.insert(staffRoles).values(
          input.roleIds.map((roleId) => ({
            staffAccountId: id,
            roleId,
          })),
        );
      }
      await touchStaffAccount(tx, id);
      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.account.replace_roles',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: id,
        requestId: audit.requestId,
        metadata: { roleIds: input.roleIds },
      });
    });

    return this.getStaff(id);
  }

  async replaceDataScopes(
    id: string,
    input: StaffAdminReplaceDataScopes,
    audit: StaffAdminAuditContext,
  ) {
    if (id === audit.actorStaffAccountId) throw new StaffAdminError('SELF_LOCKOUT');

    await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      const [target] = await tx
        .select({ id: staffAccounts.id, updatedAt: staffAccounts.updatedAt })
        .from(staffAccounts)
        .where(eq(staffAccounts.id, id))
        .limit(1);
      if (!target) throw new StaffAdminError('NOT_FOUND');
      if (target.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw new StaffAdminError('CONFLICT');
      }
      await assertCanManageStaff(tx, id, audit.actorStaffAccountId);
      await ensureScopeTargetsExist(tx, input.dataScopes);
      const permissionRows = await tx
        .select({ key: permissions.key })
        .from(staffRoles)
        .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(staffRoles.staffAccountId, id));
      assertStaffScopePermissionCompatibility(
        input.dataScopes.map((scope) => scope.type),
        permissionRows.map((permission) => permission.key),
      );
      await tx.delete(staffDataScopes).where(eq(staffDataScopes.staffAccountId, id));
      if (input.dataScopes.length > 0) {
        await tx.insert(staffDataScopes).values(
          input.dataScopes.map((scope) => ({
            staffAccountId: id,
            scopeType: scope.type,
            scopeId: scope.id,
          })),
        );
      }
      await touchStaffAccount(tx, id);
      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.account.replace_data_scopes',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: id,
        requestId: audit.requestId,
        metadata: { dataScopes: input.dataScopes },
      });
    });

    return this.getStaff(id);
  }

  async listRoles() {
    const roleRows = await this.db
      .select({
        id: roles.id,
        key: roles.key,
        displayName: roles.displayName,
        description: roles.description,
        createdAt: roles.createdAt,
        updatedAt: roles.updatedAt,
      })
      .from(roles)
      .orderBy(roles.key);

    if (roleRows.length === 0) return { items: [] };

    const permissionRows = await this.db
      .select({
        roleId: rolePermissions.roleId,
        id: permissions.id,
        key: permissions.key,
        displayName: permissions.displayName,
        description: permissions.description,
      })
      .from(rolePermissions)
      .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
      .where(
        inArray(
          rolePermissions.roleId,
          roleRows.map((role) => role.id),
        ),
      );

    const permissionsByRole = new Map<string, typeof permissionRows>();
    for (const permission of permissionRows) {
      const bucket = permissionsByRole.get(permission.roleId) ?? [];
      bucket.push(permission);
      permissionsByRole.set(permission.roleId, bucket);
    }

    return {
      items: roleRows.map((role) => ({
        id: role.id,
        key: role.key,
        displayName: role.displayName,
        description: role.description,
        createdAt: role.createdAt.toISOString(),
        updatedAt: role.updatedAt.toISOString(),
        permissions: (permissionsByRole.get(role.id) ?? [])
          .map((permission) => ({
            id: permission.id,
            key: permission.key,
            displayName: permission.displayName,
            description: permission.description,
          }))
          .sort((a, b) => a.key.localeCompare(b.key)),
      })),
    };
  }

  async listPermissions() {
    return {
      items: await this.db
        .select({
          id: permissions.id,
          key: permissions.key,
          displayName: permissions.displayName,
          description: permissions.description,
        })
        .from(permissions)
        .orderBy(permissions.key),
    };
  }

  async createRole(input: StaffAdminCreateRole, audit: StaffAdminAuditContext) {
    const roleId = await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      await ensurePermissionReferences(tx, input.permissionIds);
      const permissionRows = input.permissionIds.length
        ? await tx
            .select({ key: permissions.key })
            .from(permissions)
            .where(inArray(permissions.id, input.permissionIds))
        : [];
      assertPermissionCeiling(
        permissionRows.map((permission) => permission.key),
        await loadStaffPermissionKeys(tx, audit.actorStaffAccountId),
      );
      const now = new Date();
      const [created] = await tx
        .insert(roles)
        .values({
          key: input.key,
          displayName: input.displayName,
          description: input.description,
          createdAt: now,
          updatedAt: now,
        })
        .onConflictDoNothing({ target: roles.key })
        .returning({ id: roles.id });
      if (!created) throw new StaffAdminError('CONFLICT');
      if (input.permissionIds.length > 0) {
        await tx
          .insert(rolePermissions)
          .values(
            input.permissionIds.map((permissionId) => ({ roleId: created.id, permissionId })),
          );
      }
      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.role.create',
        resourceType: 'ROLE',
        resourceId: created.id,
        requestId: audit.requestId,
        metadata: { key: input.key, permissionIds: input.permissionIds },
      });
      return created.id;
    });
    return this.getRole(roleId);
  }

  async updateRole(id: string, input: StaffAdminUpdateRole, audit: StaffAdminAuditContext) {
    await this.db.transaction(async (tx) => {
      await lockRbacAdministration(tx);
      await assertActorCanManageStaff(tx, audit.actorStaffAccountId);
      const [role] = await tx
        .select({
          id: roles.id,
          displayName: roles.displayName,
          description: roles.description,
          updatedAt: roles.updatedAt,
        })
        .from(roles)
        .where(eq(roles.id, id))
        .limit(1);
      if (!role) throw new StaffAdminError('NOT_FOUND');
      const [selfAssignment] = await tx
        .select({ roleId: staffRoles.roleId })
        .from(staffRoles)
        .where(
          and(eq(staffRoles.staffAccountId, audit.actorStaffAccountId), eq(staffRoles.roleId, id)),
        )
        .limit(1);
      if (selfAssignment) throw new StaffAdminError('SELF_LOCKOUT');
      if (role.updatedAt.toISOString() !== input.expectedUpdatedAt) {
        throw new StaffAdminError('CONFLICT');
      }
      await assertCanManageRoleAssignments(tx, id, audit.actorStaffAccountId);
      await ensurePermissionReferences(tx, input.permissionIds);
      const permissionRows = input.permissionIds.length
        ? await tx
            .select({ key: permissions.key })
            .from(permissions)
            .where(inArray(permissions.id, input.permissionIds))
        : [];
      const assignedScopeRows = await tx
        .select({ type: staffDataScopes.scopeType })
        .from(staffRoles)
        .innerJoin(staffDataScopes, eq(staffRoles.staffAccountId, staffDataScopes.staffAccountId))
        .where(eq(staffRoles.roleId, id));
      const previousPermissionRows = await tx
        .select({ id: rolePermissions.permissionId, key: permissions.key })
        .from(rolePermissions)
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(rolePermissions.roleId, id));
      assertPermissionCeiling(
        previousPermissionRows.map((permission) => permission.key),
        await loadStaffPermissionKeys(tx, audit.actorStaffAccountId),
      );
      assertPermissionCeiling(
        permissionRows.map((permission) => permission.key),
        await loadStaffPermissionKeys(tx, audit.actorStaffAccountId),
      );
      assertStaffScopePermissionCompatibility(
        assignedScopeRows.map((scope) => scope.type),
        permissionRows.map((permission) => permission.key),
      );

      await tx
        .update(roles)
        .set({
          displayName: input.displayName,
          description: input.description,
          updatedAt: sql`greatest(now(), ${roles.updatedAt} + interval '1 millisecond')`,
        })
        .where(eq(roles.id, id));
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, id));
      if (input.permissionIds.length > 0) {
        await tx
          .insert(rolePermissions)
          .values(input.permissionIds.map((permissionId) => ({ roleId: id, permissionId })));
      }
      await tx.insert(auditLogs).values({
        actorStaffAccountId: audit.actorStaffAccountId,
        actionKey: 'staff.role.update',
        resourceType: 'ROLE',
        resourceId: id,
        requestId: audit.requestId,
        metadata: {
          previousDisplayName: role.displayName,
          previousDescription: role.description,
          previousPermissionIds: previousPermissionRows.map((permission) => permission.id),
          displayName: input.displayName,
          description: input.description,
          permissionIds: input.permissionIds,
        },
      });
    });
    return this.getRole(id);
  }

  private async enrichStaff(rows: StaffRow[]) {
    if (rows.length === 0) return [];
    const ids = rows.map((row) => row.id);

    const [roleRows, scopeRows] = await Promise.all([
      this.db
        .select({
          staffAccountId: staffRoles.staffAccountId,
          id: roles.id,
          key: roles.key,
          displayName: roles.displayName,
        })
        .from(staffRoles)
        .innerJoin(roles, eq(staffRoles.roleId, roles.id))
        .where(inArray(staffRoles.staffAccountId, ids)),
      this.db
        .select({
          staffAccountId: staffDataScopes.staffAccountId,
          type: staffDataScopes.scopeType,
          id: staffDataScopes.scopeId,
        })
        .from(staffDataScopes)
        .where(inArray(staffDataScopes.staffAccountId, ids)),
    ]);

    const rolesByStaff = new Map<string, Array<{ id: string; key: string; displayName: string }>>();
    for (const role of roleRows) {
      const bucket = rolesByStaff.get(role.staffAccountId) ?? [];
      bucket.push({ id: role.id, key: role.key, displayName: role.displayName });
      rolesByStaff.set(role.staffAccountId, bucket);
    }

    const scopesByStaff = new Map<string, Array<{ type: StaffDataScopeType; id: string | null }>>();
    for (const scope of scopeRows) {
      const type = scope.type as StaffDataScopeType;
      if (!staffDataScopeTypes.includes(type)) continue;
      const bucket = scopesByStaff.get(scope.staffAccountId) ?? [];
      bucket.push({ type, id: scope.id });
      scopesByStaff.set(scope.staffAccountId, bucket);
    }

    return rows.map((row) => ({
      id: row.id,
      loginIdentifier: row.loginIdentifier,
      enabled: row.enabled,
      roles: (rolesByStaff.get(row.id) ?? []).sort((a, b) => a.key.localeCompare(b.key)),
      dataScopes: (scopesByStaff.get(row.id) ?? []).sort((a, b) =>
        `${a.type}:${a.id ?? ''}`.localeCompare(`${b.type}:${b.id ?? ''}`),
      ),
      lastLoginAt: row.lastLoginAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    }));
  }

  private async getRole(id: string) {
    const role = (await this.listRoles()).items.find((item) => item.id === id);
    if (!role) throw new StaffAdminError('NOT_FOUND');
    return role;
  }
}

type RbacTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

async function lockRbacAdministration(tx: RbacTransaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('xiaohai.staff-rbac-admin'))`);
}

async function assertActorCanManageStaff(tx: RbacTransaction, actorStaffAccountId: string) {
  const [actor] = await tx
    .select({ id: staffAccounts.id, enabled: staffAccounts.enabled })
    .from(staffAccounts)
    .where(eq(staffAccounts.id, actorStaffAccountId))
    .limit(1);
  if (!actor?.enabled) throw new StaffAdminError('DELEGATION_FORBIDDEN');

  const [globalScope, permissionKeys] = await Promise.all([
    tx
      .select({ id: staffDataScopes.id })
      .from(staffDataScopes)
      .where(
        and(
          eq(staffDataScopes.staffAccountId, actorStaffAccountId),
          eq(staffDataScopes.scopeType, 'GLOBAL'),
        ),
      )
      .limit(1),
    loadStaffPermissionKeys(tx, actorStaffAccountId),
  ]);
  if (globalScope.length === 0 || !permissionKeys.includes('staff.manage')) {
    throw new StaffAdminError('DELEGATION_FORBIDDEN');
  }
}

async function ensureScopeTargetsExist(
  tx: RbacTransaction,
  scopes: StaffAdminReplaceDataScopes['dataScopes'],
) {
  const regionIds = scopes
    .filter((scope) => scope.type === 'REGION')
    .map((scope) => scope.id)
    .filter((id): id is string => id !== null);
  const franchiseeIds = scopes
    .filter((scope) => scope.type === 'FRANCHISEE')
    .map((scope) => scope.id)
    .filter((id): id is string => id !== null);
  const storeIds = scopes
    .filter((scope) => scope.type === 'STORE')
    .map((scope) => scope.id)
    .filter((id): id is string => id !== null);

  const [regionRows, franchiseeRows, storeRows] = await Promise.all([
    regionIds.length
      ? tx.select({ id: regions.id }).from(regions).where(inArray(regions.id, regionIds))
      : Promise.resolve([]),
    franchiseeIds.length
      ? tx
          .select({ id: franchisees.id })
          .from(franchisees)
          .where(inArray(franchisees.id, franchiseeIds))
      : Promise.resolve([]),
    storeIds.length
      ? tx.select({ id: stores.id }).from(stores).where(inArray(stores.id, storeIds))
      : Promise.resolve([]),
  ]);

  if (
    regionRows.length !== regionIds.length ||
    franchiseeRows.length !== franchiseeIds.length ||
    storeRows.length !== storeIds.length
  ) {
    throw new StaffAdminError('INVALID_REFERENCE');
  }
}

async function ensureRoleReferences(tx: RbacTransaction, roleIds: string[]) {
  if (roleIds.length === 0) return;
  const rows = await tx.select({ id: roles.id }).from(roles).where(inArray(roles.id, roleIds));
  if (rows.length !== roleIds.length) throw new StaffAdminError('INVALID_REFERENCE');
}

async function ensurePermissionReferences(tx: RbacTransaction, permissionIds: string[]) {
  if (permissionIds.length === 0) return;
  const rows = await tx
    .select({ id: permissions.id })
    .from(permissions)
    .where(inArray(permissions.id, permissionIds));
  if (rows.length !== permissionIds.length) throw new StaffAdminError('INVALID_REFERENCE');
}

async function loadStaffPermissionKeys(tx: RbacTransaction, staffAccountId: string) {
  const rows = await tx
    .select({ key: permissions.key })
    .from(staffRoles)
    .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(staffRoles.staffAccountId, staffAccountId));
  return [...new Set(rows.map((row) => row.key))];
}

async function assertCanManageStaff(
  tx: RbacTransaction,
  staffAccountId: string,
  actorStaffAccountId: string,
) {
  const [targetPermissionKeys, actorPermissionKeys] = await Promise.all([
    loadStaffPermissionKeys(tx, staffAccountId),
    loadStaffPermissionKeys(tx, actorStaffAccountId),
  ]);
  assertPermissionCeiling(targetPermissionKeys, actorPermissionKeys);
}

async function assertCanManageRoleAssignments(
  tx: RbacTransaction,
  roleId: string,
  actorStaffAccountId: string,
) {
  const assignedAccounts = await tx
    .select({ staffAccountId: staffRoles.staffAccountId })
    .from(staffRoles)
    .where(eq(staffRoles.roleId, roleId));
  for (const account of assignedAccounts) {
    await assertCanManageStaff(tx, account.staffAccountId, actorStaffAccountId);
  }
}

export function assertPermissionCeiling(
  delegatedPermissionKeys: string[],
  actorPermissionKeys: string[],
) {
  const actorPermissions = new Set(actorPermissionKeys);
  if (delegatedPermissionKeys.some((key) => !actorPermissions.has(key))) {
    throw new StaffAdminError('DELEGATION_FORBIDDEN');
  }
}

async function touchStaffAccount(tx: RbacTransaction, staffAccountId: string) {
  await tx
    .update(staffAccounts)
    .set({
      updatedAt: sql`greatest(now(), ${staffAccounts.updatedAt} + interval '1 millisecond')`,
    })
    .where(eq(staffAccounts.id, staffAccountId));
}

export function assertStaffScopePermissionCompatibility(
  scopeTypes: string[],
  permissionKeys: string[],
) {
  if (scopeTypes.length === 0 || scopeTypes.every((type) => type === 'GLOBAL')) return;
  if (permissionKeys.some((key) => !STORE_SCOPED_STAFF_PERMISSION_KEYS.has(key))) {
    throw new StaffAdminError('SCOPE_PERMISSION_CONFLICT');
  }
}
