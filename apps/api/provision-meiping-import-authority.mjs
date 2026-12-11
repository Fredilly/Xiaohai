#!/usr/bin/env node
/**
 * One-time, operator-only Meiping import authority provisioning / retirement.
 *
 * Two-person model:
 *   - named import operator: inventory.receive + inventory.stocktake +
 *     meiping.import.preview + meiping.import.execute
 *   - distinct named approver: meiping.correction.review + meiping.import.approve
 * Both accounts must already exist, be enabled, hold stores.read and have
 * exactly the same approved STORE scope. This program never grants stores.read.
 *
 * Runs inside the exact pinned API runtime, no image change:
 *
 *   docker run --rm -i --network <production-network> --env-file production.env \
 *     -e MEIPING_GRANT_MODE=GRANT \
 *     -e MEIPING_GRANT_OPERATOR=<operator-name> \
 *     -e MEIPING_GRANT_OPERATOR_ACCOUNT_ID=<global-staff-manage-uuid> \
 *     -e MEIPING_GRANT_APPROVAL_ID=<owner-approval-id> \
 *     -e MEIPING_GRANT_APPROVAL_EXPIRES_EPOCH=<owner-approval-expiry> \
 *     -e MEIPING_GRANT_APPROVED_SCRIPT_SHA256=<reviewed-script-sha256> \
 *     -e MEIPING_GRANT_STORE_ID=<approved-store-uuid> \
 *     -e MEIPING_GRANT_IMPORT_OPERATOR_ACCOUNT_ID=<operator-uuid> \
 *     -e MEIPING_GRANT_IMPORT_OPERATOR_LOGIN=<operator-login> \
 *     -e MEIPING_GRANT_APPROVER_ACCOUNT_ID=<approver-uuid> \
 *     -e MEIPING_GRANT_APPROVER_LOGIN=<approver-login> \
 *     -e MEIPING_GRANT_EXPECTED_DATABASE=<db> \
 *     -e MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER=<id> \
 *     -v /secure/provision-meiping-import-authority.mjs:/app/apps/api/provision-meiping-import-authority.mjs:ro \
 *     --entrypoint node <API_IMAGE>@<DIGEST> \
 *     /app/apps/api/provision-meiping-import-authority.mjs
 *
 * It never changes the owner account, creates accounts/stores/scopes, or
 * enables the execution flag.
 */
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

class GrantError extends Error {}

function refuse(message) {
  process.stderr.write(`MEIPING_GRANT_REFUSED: ${message}\n`);
  process.exit(1);
}

const IMPORT_PERMISSIONS = [
  { key: 'meiping.import.preview', displayName: 'Preview Meiping import batches' },
  { key: 'meiping.import.approve', displayName: 'Approve Meiping import batches' },
  { key: 'meiping.import.execute', displayName: 'Execute Meiping import batches' },
];
const REQUIRED_EXISTING_PERMISSION_KEYS = [
  'stores.read',
  'inventory.receive',
  'inventory.stocktake',
  'meiping.correction.review',
];
const ROLES = [
  {
    key: 'MEIPING_IMPORT_OPERATOR',
    permissions: [
      'inventory.receive',
      'inventory.stocktake',
      'meiping.import.preview',
      'meiping.import.execute',
    ],
    env: 'MEIPING_GRANT_IMPORT_OPERATOR_LOGIN',
    accountIdEnv: 'MEIPING_GRANT_IMPORT_OPERATOR_ACCOUNT_ID',
  },
  {
    key: 'MEIPING_IMPORT_APPROVER',
    permissions: ['meiping.correction.review', 'meiping.import.approve'],
    env: 'MEIPING_GRANT_APPROVER_LOGIN',
    accountIdEnv: 'MEIPING_GRANT_APPROVER_ACCOUNT_ID',
  },
];
const MANAGED_PERMISSION_KEYS = [...new Set(ROLES.flatMap((role) => role.permissions))];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const sha256Pattern = /^[0-9a-f]{64}$/u;

async function main() {
  const mode = (process.env.MEIPING_GRANT_MODE ?? 'GRANT').trim().toUpperCase();
  if (mode !== 'GRANT' && mode !== 'RETIRE') refuse('mode must be GRANT or RETIRE');
  const operatorName = (process.env.MEIPING_GRANT_OPERATOR ?? '').trim();
  if (!/^[A-Za-z0-9._-]{2,64}$/u.test(operatorName)) refuse('invalid operator name');
  const operatorAccountId = (process.env.MEIPING_GRANT_OPERATOR_ACCOUNT_ID ?? '').trim();
  if (!uuidPattern.test(operatorAccountId)) refuse('valid operator account UUID required');
  const approvalId = (process.env.MEIPING_GRANT_APPROVAL_ID ?? '').trim();
  if (!/^[0-9]{6,20}$/u.test(approvalId)) refuse('invalid approval ID');
  const expiresEpoch = Number((process.env.MEIPING_GRANT_APPROVAL_EXPIRES_EPOCH ?? '').trim());
  if (!Number.isSafeInteger(expiresEpoch) || expiresEpoch < 1_000_000_000) {
    refuse('invalid approval expiry');
  }
  if (mode === 'GRANT' && Math.floor(Date.now() / 1000) > expiresEpoch) {
    refuse('approval expired');
  }
  const approvedScriptSha256 = (process.env.MEIPING_GRANT_APPROVED_SCRIPT_SHA256 ?? '').trim();
  if (!sha256Pattern.test(approvedScriptSha256)) refuse('invalid approved script SHA-256');
  const actualScriptSha256 = createHash('sha256')
    .update(await readFile(fileURLToPath(import.meta.url)))
    .digest('hex');
  if (actualScriptSha256 !== approvedScriptSha256) refuse('approved script SHA-256 mismatch');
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
    refuse('two valid login identifiers required');
  }
  if (new Set(logins).size !== 2) refuse('operator and approver must be distinct accounts');
  const targetAccountIds = ROLES.map((role) =>
    (process.env[role.accountIdEnv] ?? '').trim().toLowerCase(),
  );
  if (targetAccountIds.some((id) => !uuidPattern.test(id))) {
    refuse('two valid target account UUIDs required');
  }
  if (new Set(targetAccountIds).size !== 2) {
    refuse('operator and approver account UUIDs must be distinct');
  }
  if (targetAccountIds.includes(operatorAccountId.toLowerCase())) {
    refuse('grant operator must be distinct from both target accounts');
  }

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
        .where(inArray(staffAccounts.id, targetAccountIds));
      if (accounts.length !== 2) throw new GrantError('one or more named accounts do not exist');
      const byId = new Map(accounts.map((account) => [account.id, account]));
      for (const [index, login] of logins.entries()) {
        if (byId.get(targetAccountIds[index])?.login !== login) {
          throw new GrantError('target account UUID and login binding mismatch');
        }
      }

      const grantAudits = await tx
        .select({
          actorStaffAccountId: auditLogs.actorStaffAccountId,
          resourceId: auditLogs.resourceId,
          metadata: auditLogs.metadata,
        })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actionKey, 'meiping.import.authority.grant'),
            sql`${auditLogs.metadata} ->> 'approvalId' = ${approvalId}`,
          ),
        );
      const approvalGrantAudits = grantAudits;
      const matchingGrantAudits = approvalGrantAudits.filter(
        (row) => row.actorStaffAccountId === operatorAccountId,
      );

      if (mode === 'GRANT') {
        if (approvalGrantAudits.length > 0) {
          throw new GrantError('approval has already been consumed');
        }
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
          const account = accounts.find((row) => row.login === login);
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

        const existingPermissions = await tx
          .select({ login: staffAccounts.loginIdentifier, key: permissions.key })
          .from(staffRoles)
          .innerJoin(staffAccounts, eq(staffRoles.staffAccountId, staffAccounts.id))
          .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
          .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
          .where(inArray(staffAccounts.id, targetAccountIds));
        for (const login of logins) {
          if (
            !existingPermissions.some((row) => row.login === login && row.key === 'stores.read')
          ) {
            throw new GrantError(`account ${login} must already hold stores.read`);
          }
        }
        if (existingPermissions.some((row) => MANAGED_PERMISSION_KEYS.includes(row.key))) {
          throw new GrantError('a target account already holds a managed one-time permission');
        }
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
          throw new GrantError('all authority roles must exist to retire');
        }
        if (matchingGrantAudits.length !== ROLES.length) {
          throw new GrantError('matching grant audit binding is missing');
        }
        const retired = [];
        for (const [index, definition] of ROLES.entries()) {
          const role = existingRoles.find((row) => row.key === definition.key);
          const account = byId.get(targetAccountIds[index]);
          const expectedPermissions = [...definition.permissions].sort();
          const grantAudit = matchingGrantAudits.find(
            (row) =>
              row.resourceId === account.id &&
              row.metadata?.targetAccountId === account.id &&
              row.metadata?.targetLogin === logins[index] &&
              row.metadata?.roleKey === definition.key,
          );
          if (
            !grantAudit ||
            grantAudit.metadata?.approvedStoreId !== approvedStoreId ||
            grantAudit.metadata?.targetDatabase !== expectedDatabase ||
            grantAudit.metadata?.systemIdentifier !== expectedSystemIdentifier ||
            grantAudit.metadata?.approvedScriptSha256 !== approvedScriptSha256 ||
            grantAudit.metadata?.approvalExpiresEpoch !== expiresEpoch ||
            JSON.stringify([...(grantAudit.metadata?.permissionKeys ?? [])].sort()) !==
              JSON.stringify(expectedPermissions)
          ) {
            throw new GrantError('retirement binding does not match the approved grant');
          }
          const assignments = await tx
            .select({ staffAccountId: staffRoles.staffAccountId })
            .from(staffRoles)
            .where(eq(staffRoles.roleId, role.id));
          if (assignments.length !== 1 || assignments[0].staffAccountId !== account.id) {
            throw new GrantError(
              `role ${definition.key} is not assigned exactly to the approved account`,
            );
          }
          const linked = await tx
            .select({ key: permissions.key })
            .from(rolePermissions)
            .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
            .where(eq(rolePermissions.roleId, role.id));
          const actual = linked.map((row) => row.key).sort();
          if (JSON.stringify(actual) !== JSON.stringify(expectedPermissions)) {
            throw new GrantError(`role ${definition.key} has unexpected permissions`);
          }
          await tx.delete(staffRoles).where(eq(staffRoles.roleId, role.id));
          await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, role.id));
          await tx.delete(roles).where(eq(roles.id, role.id));
          await tx
            .update(staffAccounts)
            .set({
              sessionVersion: sql`${staffAccounts.sessionVersion} + 1`,
              updatedAt: new Date(),
            })
            .where(eq(staffAccounts.id, account.id));
          await tx.insert(auditLogs).values({
            actorStaffAccountId: operatorAccountId,
            actionKey: 'meiping.import.authority.retire',
            resourceType: 'STAFF_ACCOUNT',
            resourceId: account.id,
            requestId: `meiping-retire-${randomUUID()}`,
            metadata: {
              operator: operatorName,
              approvalId,
              approvalExpiresEpoch: expiresEpoch,
              approvedScriptSha256,
              targetDatabase: expectedDatabase,
              systemIdentifier: expectedSystemIdentifier,
              targetAccountId: account.id,
              targetLogin: logins[index],
              roleKey: definition.key,
              permissionKeys: definition.permissions,
              approvedStoreId,
              utc: new Date().toISOString(),
            },
          });
          retired.push(`${logins[index]}|${definition.key}|${definition.permissions.join(',')}`);
        }
        return { action: 'RETIRE', rows: retired };
      }

      if (existingRoles.length)
        throw new GrantError('authority roles already exist; nothing changed');

      await tx.insert(permissions).values(IMPORT_PERMISSIONS).onConflictDoNothing();
      const permissionRows = await tx
        .select({ id: permissions.id, key: permissions.key })
        .from(permissions)
        .where(
          inArray(permissions.key, [
            ...MANAGED_PERMISSION_KEYS,
            ...REQUIRED_EXISTING_PERMISSION_KEYS,
          ]),
        );
      const permissionId = new Map(permissionRows.map((row) => [row.key, row.id]));
      const requiredCatalogKeys = new Set([
        ...MANAGED_PERMISSION_KEYS,
        ...REQUIRED_EXISTING_PERMISSION_KEYS,
      ]);
      if (
        permissionRows.length !== requiredCatalogKeys.size ||
        [...requiredCatalogKeys].some((key) => !permissionId.has(key))
      ) {
        throw new GrantError('required permission catalog is incomplete');
      }

      const granted = [];
      for (const [index, definition] of ROLES.entries()) {
        const account = byId.get(targetAccountIds[index]);
        const [role] = await tx
          .insert(roles)
          .values({
            key: definition.key,
            displayName: definition.key.replaceAll('_', ' ').toLowerCase(),
            description: `One-time bounded Meiping import authority (approval ${approvalId})`,
          })
          .returning({ id: roles.id });
        if (!role) throw new GrantError('role creation failed');
        await tx.insert(rolePermissions).values(
          definition.permissions.map((permission) => ({
            roleId: role.id,
            permissionId: permissionId.get(permission),
          })),
        );
        await tx.insert(staffRoles).values({ staffAccountId: account.id, roleId: role.id });
        await tx
          .update(staffAccounts)
          .set({
            sessionVersion: sql`${staffAccounts.sessionVersion} + 1`,
            updatedAt: new Date(),
          })
          .where(eq(staffAccounts.id, account.id));
        await tx.insert(auditLogs).values({
          actorStaffAccountId: operatorAccountId,
          actionKey: 'meiping.import.authority.grant',
          resourceType: 'STAFF_ACCOUNT',
          resourceId: account.id,
          requestId: `meiping-grant-${randomUUID()}`,
          metadata: {
            operator: operatorName,
            approvalId,
            approvalExpiresEpoch: expiresEpoch,
            approvedScriptSha256,
            targetDatabase: expectedDatabase,
            systemIdentifier: expectedSystemIdentifier,
            targetAccountId: account.id,
            targetLogin: logins[index],
            roleKey: definition.key,
            permissionKeys: definition.permissions,
            approvedStoreId,
            utc: new Date().toISOString(),
          },
        });
        granted.push(`${logins[index]}|${definition.key}|${definition.permissions.join(',')}`);
      }
      return { action: 'GRANT', rows: granted };
    });

    process.stdout.write(
      [
        `MEIPING_${summary.action}_OK`,
        `operator=${operatorName}`,
        `operator_account_id=${operatorAccountId}`,
        `approval_id=${approvalId}`,
        `approval_expires_epoch=${expiresEpoch}`,
        `approved_script_sha256=${approvedScriptSha256}`,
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
