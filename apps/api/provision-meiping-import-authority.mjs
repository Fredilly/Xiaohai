#!/usr/bin/env node
/**
 * One-time, operator-only Meiping import authority provisioning.
 *
 * Runs inside the exact pinned API runtime, no image change:
 *
 *   docker run --rm -i --network <production-network> --env-file production.env \
 *     -e MEIPING_GRANT_OPERATOR=<operator> \
 *     -e MEIPING_GRANT_APPROVAL_ID=<owner-approval-id> \
 *     -e MEIPING_GRANT_PREVIEW_LOGIN=<login> \
 *     -e MEIPING_GRANT_APPROVE_LOGIN=<login> \
 *     -e MEIPING_GRANT_EXECUTE_LOGIN=<login> \
 *     -e MEIPING_GRANT_EXPECTED_DATABASE=<db> \
 *     -e MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER=<id> \
 *     -v /secure/provision-meiping-import-authority.mjs:/app/apps/api/provision-meiping-import-authority.mjs:ro \
 *     --entrypoint node <API_IMAGE>@<DIGEST> \
 *     /app/apps/api/provision-meiping-import-authority.mjs
 *
 * It creates three single-purpose roles and assigns one to each named existing
 * account. It never changes the owner account, never creates accounts, stores
 * or scopes, and never enables the execution flag.
 */
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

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

async function main() {
  const operator = (process.env.MEIPING_GRANT_OPERATOR ?? '').trim();
  if (!/^[A-Za-z0-9._-]{2,64}$/u.test(operator)) refuse('invalid operator');
  const approvalId = (process.env.MEIPING_GRANT_APPROVAL_ID ?? '').trim();
  if (!/^[0-9]{6,20}$/u.test(approvalId)) refuse('invalid approval ID');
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

      const existingRoles = await tx
        .select({ key: roles.key })
        .from(roles)
        .where(
          inArray(
            roles.key,
            ROLES.map((role) => role.key),
          ),
        );
      if (existingRoles.length)
        throw new GrantError('authority roles already exist; nothing changed');

      const accounts = await tx
        .select({
          id: staffAccounts.id,
          login: staffAccounts.loginIdentifier,
          enabled: staffAccounts.enabled,
        })
        .from(staffAccounts)
        .where(inArray(staffAccounts.loginIdentifier, logins));
      if (accounts.length !== 3) throw new GrantError('one or more named accounts do not exist');
      if (accounts.some((account) => !account.enabled))
        throw new GrantError('named account is disabled');
      const byLogin = new Map(accounts.map((account) => [account.login, account]));

      const scopes = await tx
        .select({
          staffAccountId: staffDataScopes.staffAccountId,
          scopeId: staffDataScopes.scopeId,
        })
        .from(staffDataScopes)
        .where(
          and(
            inArray(
              staffDataScopes.staffAccountId,
              accounts.map((account) => account.id),
            ),
            eq(staffDataScopes.scopeType, 'STORE'),
          ),
        );
      for (const login of logins) {
        const account = byLogin.get(login);
        if (!scopes.some((scope) => scope.staffAccountId === account.id && scope.scopeId)) {
          throw new GrantError(`account ${login} has no STORE scope`);
        }
      }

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
          actorStaffAccountId: account.id,
          actionKey: 'meiping.import.authority.grant',
          resourceType: 'STAFF_ACCOUNT',
          resourceId: account.id,
          requestId: `meiping-grant-${randomUUID()}`,
          metadata: {
            operator,
            approvalId,
            targetDatabase: expectedDatabase,
            systemIdentifier: expectedSystemIdentifier,
            roleKey: definition.key,
            permissionKey: definition.permission,
            storeScopeIds: scopes
              .filter((scope) => scope.staffAccountId === account.id)
              .map((scope) => scope.scopeId),
            utc: new Date().toISOString(),
          },
        });
        granted.push({ login, roleKey: definition.key, permission: definition.permission });
      }
      return granted;
    });

    process.stdout.write(
      [
        'MEIPING_GRANT_OK',
        `operator=${operator}`,
        `approval_id=${approvalId}`,
        `database=${expectedDatabase}`,
        `system_identifier=${expectedSystemIdentifier}`,
        ...summary.map((row) => `granted=${row.login}|${row.roleKey}|${row.permission}`),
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
