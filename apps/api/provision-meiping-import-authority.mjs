#!/usr/bin/env node
/**
 * One-time, operator-only Meiping import authority provisioning / retirement.
 *
 * Runs inside the exact pinned API runtime, no image change. Example:
 *
 *   docker run --rm -i --network <production-network> --env-file production.env \
 *     -e MEIPING_GRANT_MODE=GRANT \
 *     -e MEIPING_GRANT_OPERATOR=<operator-name> \
 *     -e MEIPING_GRANT_OPERATOR_ACCOUNT_ID=<global-staff-manage-uuid> \
 *     -e MEIPING_GRANT_APPROVAL_ID=<owner-approval-id> \
 *     -e MEIPING_GRANT_STORE_ID=<approved-store-uuid> \
 *     -e MEIPING_GRANT_PREVIEW_LOGIN=<login> \
 *     -e MEIPING_GRANT_APPROVE_LOGIN=<login> \
 *     -e MEIPING_GRANT_EXECUTE_LOGIN=<login> \
 *     -e MEIPING_GRANT_EXPECTED_DATABASE=<db> \
 *     -e MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER=<id> \
 *     -v /secure/provision-meiping-import-authority.mjs:/app/apps/api/provision-meiping-import-authority.mjs:ro \
 *     --entrypoint node <API_IMAGE>@<DIGEST> \
 *     /app/apps/api/provision-meiping-import-authority.mjs
 *
 * GRANT creates three single-purpose roles on three named existing accounts and
 * records the real operator as the audit actor. RETIRE removes the same roles,
 * their permission links and assignments, and audits the removal. It never
 * changes the owner account, creates accounts/stores/scopes, or enables the
 * execution flag.
 */
import { randomUUID } from 'node:crypto';

class GrantError extends Error {}

function refuse(message) {
  process.stderr.write(`MEIPING_GRANT_REFUSED: ${message}\n`);
  process.exit(1);
}

const PERMISSIONS = [
  { key: 'meiping.import.preview', displayName: 'Preview Meiping import batches' },
  { key: 'meiping.import.approve', displayName: 'Approve Meiping import batches' },
  { key: 'meiping.import.execute', displayName: 'Execute Meiping import batches' },
];
const ROLES = [
  {
    key: 'MEIPING_IMPORT_PREVIEW',
    permission: 'meiping.import.preview',
    env: 'MEIPING_GRANT_PREVIEW_LOGIN',
  },
  {
    key: 'MEIPING_IMPORT_APPROVE',
    permission: 'meiping.import.approve',
    env: 'MEIPING_GRANT_APPROVE_LOGIN',
  },
  {
    key: 'MEIPING_IMPORT_EXECUTE',
    permission: 'meiping.import.execute',
    env: 'MEIPING_GRANT_EXECUTE_LOGIN',
  },
];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

async function main() {
  const mode = (process.env.MEIPING_GRANT_MODE ?? 'GRANT').trim().toUpperCase();
  if (mode !== 'GRANT' && mode !== 'RETIRE') refuse('mode must be GRANT or RETIRE');
  const operatorName = (process.env.MEIPING_GRANT_OPERATOR ?? '').trim();
  if (!/^[A-Za-z0-9._-]{2,64}$/u.test(operatorName)) refuse('invalid operator name');
  const operatorAccountId = (process.env.MEIPING_GRANT_OPERATOR_ACCOUNT_ID ?? '').trim();
  if (!uuidPattern.test(operatorAccountId)) refuse('valid operator account UUID required');
  const approvalId = (process.env.MEIPING_GRANT_APPROVAL_ID ?? '').trim();
  if (!/^[0-9]{6,20}$/u.test(approvalId)) refuse('invalid approval ID');
  const approvedStoreId = (process.env.MEIPING_GRANT_STORE_ID ?? '').trim();
  if (!uuidPattern.test(approvedStoreId)) refuse('valid approved store UUID required');
  const expectedDatabase = (process.env.MEIPING_GRANT_EXPECTED_DATABASE ?? '').trim();
  const expectedSystemIdentifier = (
    process.env.MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER ?? ''
  ).trim();
  if (!expectedDatabase) refuse('expected database required');
  if (!/^[0-9]{6,24}$/u.test(expectedSystemIdentifier)) refuse('invalid system identifier');

  const logins = ROLES.map((role) => (process.env[role.env] ?? '').trim().toLowerCase());
  if (logins.some((login) => !/^[a-z0-9][a-z0-9._-]{2,63}$/u.test(login))) {
    refuse('three valid login identifiers required');
  }
  if (new Set(logins).size !== 3) refuse('the three operators must be distinct accounts');

  const [dbModule, drizzleModule] = await Promise.all([
    import('@xiaohai/db'),
    import('drizzle-orm'),
  ]);
  const {
    createDatabase,
    auditLogs,
    permissions,
    rolePermissions,
    roles,
    staffAccounts,
    staffDataScopes,
    staffRoles,
  } = dbModule;
  const { and, eq, inArray, sql } = drizzleModule;
  const { db, pool } = createDatabase(process.env);
  try {
    const identityResult = await db.execute(sql`
      select current_database() as database_name,
             (select system_identifier::text from pg_control_system()) as system_identifier
    `);
    const identity = (identityResult.rows ?? identityResult)[0];
    if (identity?.database_name !== expectedDatabase) refuse('target database mismatch');
    if (identity?.system_identifier !== expectedSystemIdentifier) {
      refuse('target database system identifier mismatch');
    }

    const summary = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('xiaohai.staff-rbac-admin'))`);

      const [operator] = await tx
        .select({
          id: staffAccounts.id,
          login: staffAccounts.loginIdentifier,
          enabled: staffAccounts.enabled,
        })
        .from(staffAccounts)
        .where(eq(staffAccounts.id, operatorAccountId))
        .limit(1);
      if (!operator?.enabled) throw new GrantError('operator account missing or disabled');
      const operatorGlobal = await tx
        .select({ id: staffDataScopes.id })
        .from(staffDataScopes)
        .where(
          and(
            eq(staffDataScopes.staffAccountId, operatorAccountId),
            eq(staffDataScopes.scopeType, 'GLOBAL'),
          ),
        )
        .limit(1);
      const operatorPermissions = await tx
        .select({ key: permissions.key })
        .from(staffRoles)
        .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(staffRoles.staffAccountId, operatorAccountId));
      if (
        operatorGlobal.length !== 1 ||
        !operatorPermissions.some((p) => p.key === 'staff.manage')
      ) {
        throw new GrantError('operator lacks GLOBAL staff.manage');
      }

      const accounts = await tx
        .select({
          id: staffAccounts.id,
          login: staffAccounts.loginIdentifier,
          enabled: staffAccounts.enabled,
        })
        .from(staffAccounts)
        .where(inArray(staffAccounts.loginIdentifier, logins));
      if (accounts.length !== 3) throw new GrantError('one or more named accounts do not exist');
      const byLogin = new Map(accounts.map((account) => [account.login, account]));

      if (mode === 'GRANT') {
        if (accounts.some((account) => !account.enabled)) {
          throw new GrantError('named account is disabled');
        }
        const scopes = await tx
          .select({
            staffAccountId: staffDataScopes.staffAccountId,
            scopeType: staffDataScopes.scopeType,
            scopeId: staffDataScopes.scopeId,
          })
          .from(staffDataScopes)
          .where(
            inArray(
              staffDataScopes.staffAccountId,
              accounts.map((account) => account.id),
            ),
          );
        for (const login of logins) {
          const account = byLogin.get(login);
          const own = scopes.filter((scope) => scope.staffAccountId === account.id);
          if (
            own.length !== 1 ||
            own[0].scopeType !== 'STORE' ||
            own[0].scopeId !== approvedStoreId
          ) {
            throw new GrantError(
              `account ${login} must have exactly the approved STORE scope and no other scope`,
            );
          }
        }
      }

      const existingImportPermissions = await tx
        .select({ login: staffAccounts.loginIdentifier, key: permissions.key })
        .from(staffRoles)
        .innerJoin(staffAccounts, eq(staffRoles.staffAccountId, staffAccounts.id))
        .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(inArray(staffAccounts.loginIdentifier, logins));
      if (
        mode === 'GRANT' &&
        existingImportPermissions.some((row) => row.key.startsWith('meiping.import.'))
      ) {
        throw new GrantError('a target account already holds a Meiping import permission');
      }

      const existingRoles = await tx
        .select({ id: roles.id, key: roles.key })
        .from(roles)
        .where(
          inArray(
            roles.key,
            ROLES.map((role) => role.key),
          ),
        );

      if (mode === 'RETIRE') {
        if (existingRoles.length !== ROLES.length) {
          throw new GrantError('all three authority roles must exist to retire');
        }
        const retired = [];
        for (const [index, definition] of ROLES.entries()) {
          const role = existingRoles.find((row) => row.key === definition.key);
          const login = logins[index];
          const account = byLogin.get(login);
          const assignments = await tx
            .select({ staffAccountId: staffRoles.staffAccountId })
            .from(staffRoles)
            .where(eq(staffRoles.roleId, role.id));
          if (assignments.length !== 1 || assignments[0].staffAccountId !== account.id) {
            throw new GrantError(
              `role ${definition.key} is not assigned exactly to the approved account`,
            );
          }
          const rolePermissionRows = await tx
            .select({ permissionId: rolePermissions.permissionId })
            .from(rolePermissions)
            .where(eq(rolePermissions.roleId, role.id));
          if (rolePermissionRows.length !== 1) {
            throw new GrantError(`role ${definition.key} has unexpected permissions`);
          }
          const removedLinks = await tx
            .delete(staffRoles)
            .where(eq(staffRoles.roleId, role.id))
            .returning({ roleId: staffRoles.roleId });
          if (removedLinks.length !== 1)
            throw new GrantError('role assignment missing for retirement');
          await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
          await tx.delete(roles).where(eq(roles.id, role.id));
          await tx.insert(auditLogs).values({
            actorStaffAccountId: operatorAccountId,
            actionKey: 'meiping.import.authority.retire',
            resourceType: 'STAFF_ACCOUNT',
            resourceId: account.id,
            requestId: `meiping-retire-${randomUUID()}`,
            metadata: {
              operator: operatorName,
              approvalId,
              targetDatabase: expectedDatabase,
              systemIdentifier: expectedSystemIdentifier,
              targetAccountId: account.id,
              targetLogin: login,
              roleKey: definition.key,
              permissionKey: definition.permission,
              approvedStoreId,
              utc: new Date().toISOString(),
            },
          });
          retired.push(`${login}|${definition.key}`);
        }
        return { action: 'RETIRE', rows: retired };
      }

      if (existingRoles.length)
        throw new GrantError('authority roles already exist; nothing changed');

      await tx.insert(permissions).values(PERMISSIONS).onConflictDoNothing();
      const permissionRows = await tx
        .select({ id: permissions.id, key: permissions.key })
        .from(permissions)
        .where(
          inArray(
            permissions.key,
            PERMISSIONS.map((item) => item.key),
          ),
        );
      const permissionId = new Map(permissionRows.map((row) => [row.key, row.id]));
      if (permissionRows.length !== PERMISSIONS.length)
        throw new GrantError('permission provisioning failed');

      const granted = [];
      for (const [index, definition] of ROLES.entries()) {
        const login = logins[index];
        const account = byLogin.get(login);
        const [role] = await tx
          .insert(roles)
          .values({
            key: definition.key,
            displayName: definition.key.replaceAll('_', ' ').toLowerCase(),
            description: `One-time bounded Meiping import authority (approval ${approvalId})`,
          })
          .returning({ id: roles.id });
        if (!role) throw new GrantError('role creation failed');
        await tx.insert(rolePermissions).values({
          roleId: role.id,
          permissionId: permissionId.get(definition.permission),
        });
        await tx.insert(staffRoles).values({ staffAccountId: account.id, roleId: role.id });
        await tx.insert(auditLogs).values({
          actorStaffAccountId: operatorAccountId,
          actionKey: 'meiping.import.authority.grant',
          resourceType: 'STAFF_ACCOUNT',
          resourceId: account.id,
          requestId: `meiping-grant-${randomUUID()}`,
          metadata: {
            operator: operatorName,
            approvalId,
            targetDatabase: expectedDatabase,
            systemIdentifier: expectedSystemIdentifier,
            targetAccountId: account.id,
            targetLogin: login,
            roleKey: definition.key,
            permissionKey: definition.permission,
            approvedStoreId,
            utc: new Date().toISOString(),
          },
        });
        granted.push(`${login}|${definition.key}|${definition.permission}`);
      }
      return { action: 'GRANT', rows: granted };
    });

    process.stdout.write(
      [
        `MEIPING_${summary.action}_OK`,
        `operator=${operatorName}`,
        `operator_account_id=${operatorAccountId}`,
        `approval_id=${approvalId}`,
        `approved_store_id=${approvedStoreId}`,
        `database=${expectedDatabase}`,
        `system_identifier=${expectedSystemIdentifier}`,
        ...summary.rows.map((row) => `result=${row}`),
        `utc=${new Date().toISOString()}`,
        '',
      ].join('\n'),
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  if (error instanceof GrantError) {
    refuse(error.message);
    return;
  }
  const code =
    typeof error?.code === 'string' && /^[A-Z0-9_]{5,20}$/u.test(error.code)
      ? ` (code=${error.code})`
      : '';
  refuse(`database or runtime operation failed${code}; details suppressed`);
});
