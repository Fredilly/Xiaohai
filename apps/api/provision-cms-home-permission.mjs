#!/usr/bin/env node
/**
 * One-time, independently reviewed CMS HOME permission grant / retirement.
 *
 * This program does not create accounts, scopes or permissions. GRANT requires
 * a distinct enabled GLOBAL + staff.manage operator and an enabled target with
 * exactly one GLOBAL scope. It creates one role containing only
 * cms.home.manage. RETIRE verifies that exact role/target/permission binding,
 * removes only that role and rotates the target session version.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

class GrantError extends Error {}

function refuse(message) {
  process.stderr.write(`CMS_HOME_GRANT_REFUSED: ${message}\n`);
  process.exit(1);
}

const ROLE_KEY = 'CMS_HOME_EDITOR_ONESHOT';
const PERMISSION_KEY = 'cms.home.manage';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const sha256Pattern = /^[0-9a-f]{64}$/u;

function required(name, pattern) {
  const value = (process.env[name] ?? '').trim();
  if (!value || (pattern && !pattern.test(value))) throw new GrantError(`invalid ${name}`);
  return value;
}

async function main() {
  const mode = (process.env.CMS_HOME_GRANT_MODE ?? 'GRANT').trim().toUpperCase();
  if (mode !== 'GRANT' && mode !== 'RETIRE') throw new GrantError('mode must be GRANT or RETIRE');

  const operatorName = required('CMS_HOME_GRANT_OPERATOR', /^[A-Za-z0-9._-]{2,64}$/u);
  const operatorAccountId = required('CMS_HOME_GRANT_OPERATOR_ACCOUNT_ID', uuidPattern);
  const targetAccountId = required('CMS_HOME_GRANT_TARGET_ACCOUNT_ID', uuidPattern);
  const targetLogin = required(
    'CMS_HOME_GRANT_TARGET_LOGIN',
    /^[a-z0-9][a-z0-9._-]{2,63}$/u,
  ).toLowerCase();
  if (operatorAccountId === targetAccountId) {
    throw new GrantError('operator and target must be distinct; self-grant is forbidden');
  }
  const approvalId = required('CMS_HOME_GRANT_APPROVAL_ID', /^[0-9]{6,20}$/u);
  const expiresEpoch = Number(required('CMS_HOME_GRANT_APPROVAL_EXPIRES_EPOCH', /^[0-9]{10,12}$/u));
  if (!Number.isSafeInteger(expiresEpoch)) throw new GrantError('invalid approval expiry');
  if (mode === 'GRANT' && Math.floor(Date.now() / 1000) > expiresEpoch) {
    throw new GrantError('approval expired');
  }
  const expectedDatabase = required('CMS_HOME_GRANT_EXPECTED_DATABASE', /^[A-Za-z0-9_-]{1,63}$/u);
  const expectedSystemIdentifier = required(
    'CMS_HOME_GRANT_EXPECTED_SYSTEM_IDENTIFIER',
    /^[0-9]{6,24}$/u,
  );
  const approvedScriptSha256 = required('CMS_HOME_GRANT_APPROVED_SCRIPT_SHA256', sha256Pattern);
  const actualScriptSha256 = createHash('sha256')
    .update(readFileSync(fileURLToPath(import.meta.url)))
    .digest('hex');
  if (actualScriptSha256 !== approvedScriptSha256) {
    throw new GrantError('script identity mismatch');
  }

  const [dbModule, drizzleModule] = await Promise.all([
    import('@xiaohai/db'),
    import('drizzle-orm'),
  ]);
  const {
    auditLogs,
    createDatabase,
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
    if (identity?.database_name !== expectedDatabase)
      throw new GrantError('target database mismatch');
    if (identity?.system_identifier !== expectedSystemIdentifier) {
      throw new GrantError('target database system identifier mismatch');
    }

    const summary = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext('xiaohai.staff-rbac-admin'))`);

      const accounts = await tx
        .select({
          id: staffAccounts.id,
          login: staffAccounts.loginIdentifier,
          enabled: staffAccounts.enabled,
          sessionVersion: staffAccounts.sessionVersion,
        })
        .from(staffAccounts)
        .where(inArray(staffAccounts.id, [operatorAccountId, targetAccountId]));
      const operator = accounts.find((account) => account.id === operatorAccountId);
      const target = accounts.find((account) => account.id === targetAccountId);
      if (!operator?.enabled) throw new GrantError('operator account missing or disabled');
      if (!target || target.login !== targetLogin) throw new GrantError('target identity mismatch');

      const operatorScopes = await tx
        .select({ type: staffDataScopes.scopeType, id: staffDataScopes.scopeId })
        .from(staffDataScopes)
        .where(eq(staffDataScopes.staffAccountId, operatorAccountId));
      const operatorPermissions = await tx
        .select({ key: permissions.key })
        .from(staffRoles)
        .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(eq(staffRoles.staffAccountId, operatorAccountId));
      if (
        operatorScopes.length !== 1 ||
        operatorScopes[0]?.type !== 'GLOBAL' ||
        operatorScopes[0]?.id !== null ||
        !operatorPermissions.some((permission) => permission.key === 'staff.manage')
      ) {
        throw new GrantError('operator lacks exact GLOBAL staff.manage authority');
      }

      const [permission] = await tx
        .select({ id: permissions.id, key: permissions.key })
        .from(permissions)
        .where(eq(permissions.key, PERMISSION_KEY))
        .limit(1);
      if (!permission) throw new GrantError('registered cms.home.manage permission is missing');

      const [existingRole] = await tx
        .select({ id: roles.id, description: roles.description })
        .from(roles)
        .where(eq(roles.key, ROLE_KEY))
        .limit(1);

      // The grant audit survives RETIRE and is the durable, transaction-locked
      // approval-consumption record. A deleted one-shot role must never make
      // the same approval reusable.
      const consumedResult = await tx.execute(sql`
        select count(*)::int as count
        from audit_logs
        where action_key = 'cms.home.authority.grant'
          and metadata ->> 'approvalId' = ${approvalId}
      `);
      const consumedCount = Number((consumedResult.rows ?? consumedResult)[0]?.count ?? 0);
      if (mode === 'GRANT' && consumedCount > 0) {
        throw new GrantError('approval already consumed');
      }

      if (mode === 'RETIRE') {
        if (
          !existingRole ||
          existingRole.description !== `Approval ${approvalId}; target ${targetAccountId}`
        ) {
          throw new GrantError('approved CMS role binding is missing or changed');
        }
        const assignments = await tx
          .select({ staffAccountId: staffRoles.staffAccountId })
          .from(staffRoles)
          .where(eq(staffRoles.roleId, existingRole.id));
        const linkedPermissions = await tx
          .select({ key: permissions.key })
          .from(rolePermissions)
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .where(eq(rolePermissions.roleId, existingRole.id));
        if (assignments.length !== 1 || assignments[0]?.staffAccountId !== targetAccountId) {
          throw new GrantError('CMS role is not assigned exactly to the approved target');
        }
        if (linkedPermissions.length !== 1 || linkedPermissions[0]?.key !== PERMISSION_KEY) {
          throw new GrantError('CMS role permission binding changed');
        }
        await tx.delete(staffRoles).where(eq(staffRoles.roleId, existingRole.id));
        await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, existingRole.id));
        await tx.delete(roles).where(eq(roles.id, existingRole.id));
        const [rotated] = await tx
          .update(staffAccounts)
          .set({ sessionVersion: sql`${staffAccounts.sessionVersion} + 1`, updatedAt: new Date() })
          .where(eq(staffAccounts.id, targetAccountId))
          .returning({ sessionVersion: staffAccounts.sessionVersion });
        if (!rotated || rotated.sessionVersion !== target.sessionVersion + 1) {
          throw new GrantError('target session rotation failed');
        }
        await tx.insert(auditLogs).values({
          actorStaffAccountId: operatorAccountId,
          actionKey: 'cms.home.authority.retire',
          resourceType: 'STAFF_ACCOUNT',
          resourceId: targetAccountId,
          requestId: `cms-home-retire-${randomUUID()}`,
          metadata: {
            operator: operatorName,
            approvalId,
            targetDatabase: expectedDatabase,
            systemIdentifier: expectedSystemIdentifier,
            targetAccountId,
            targetLogin,
            roleKey: ROLE_KEY,
            permissionKey: PERMISSION_KEY,
            sessionVersionRotated: true,
            utc: new Date().toISOString(),
          },
        });
        return 'RETIRE';
      }

      if (!target.enabled) throw new GrantError('target account is disabled');
      const targetScopes = await tx
        .select({ type: staffDataScopes.scopeType, id: staffDataScopes.scopeId })
        .from(staffDataScopes)
        .where(eq(staffDataScopes.staffAccountId, targetAccountId));
      if (
        targetScopes.length !== 1 ||
        targetScopes[0]?.type !== 'GLOBAL' ||
        targetScopes[0]?.id !== null
      ) {
        throw new GrantError('target must have exactly one GLOBAL scope and no other scope');
      }
      const targetPermission = await tx
        .select({ key: permissions.key })
        .from(staffRoles)
        .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
        .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
        .where(
          and(eq(staffRoles.staffAccountId, targetAccountId), eq(permissions.key, PERMISSION_KEY)),
        )
        .limit(1);
      if (targetPermission.length) throw new GrantError('target already holds cms.home.manage');
      if (existingRole) throw new GrantError('bounded CMS role already exists');

      const [role] = await tx
        .insert(roles)
        .values({
          key: ROLE_KEY,
          displayName: 'CMS home editor (bounded)',
          description: `Approval ${approvalId}; target ${targetAccountId}`,
        })
        .returning({ id: roles.id });
      if (!role) throw new GrantError('role creation failed');
      await tx.insert(rolePermissions).values({ roleId: role.id, permissionId: permission.id });
      await tx.insert(staffRoles).values({ staffAccountId: targetAccountId, roleId: role.id });
      await tx.insert(auditLogs).values({
        actorStaffAccountId: operatorAccountId,
        actionKey: 'cms.home.authority.grant',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: targetAccountId,
        requestId: `cms-home-grant-${randomUUID()}`,
        metadata: {
          operator: operatorName,
          approvalId,
          approvalExpiresEpoch: expiresEpoch,
          targetDatabase: expectedDatabase,
          systemIdentifier: expectedSystemIdentifier,
          targetAccountId,
          targetLogin,
          roleKey: ROLE_KEY,
          permissionKey: PERMISSION_KEY,
          scriptSha256: actualScriptSha256,
          utc: new Date().toISOString(),
        },
      });
      return 'GRANT';
    });

    process.stdout.write(
      [
        `CMS_HOME_${summary}_OK`,
        `operator=${operatorName}`,
        `operator_account_id=${operatorAccountId}`,
        `target_account_id=${targetAccountId}`,
        `target_login=${targetLogin}`,
        `approval_id=${approvalId}`,
        `database=${expectedDatabase}`,
        `system_identifier=${expectedSystemIdentifier}`,
        `script_sha256=${actualScriptSha256}`,
        `utc=${new Date().toISOString()}`,
        '',
      ].join('\n'),
    );
  } finally {
    await pool.end();
  }
}

main().catch((error) => {
  if (error instanceof GrantError) refuse(error.message);
  const code =
    typeof error?.code === 'string' && /^[A-Z0-9_]{5,20}$/u.test(error.code)
      ? ` (code=${error.code})`
      : '';
  refuse(`database or runtime operation failed${code}; details suppressed`);
});
