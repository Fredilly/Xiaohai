import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  auditLogs,
  createDatabase,
  permissions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
  storeStaff,
  stores,
} from '@xiaohai/db';
import { normalizeStaffLoginIdentifier } from '../auth/staff-auth-service.js';
import { ScryptPasswordHasher } from '../auth/password.js';

type Database = ReturnType<typeof createDatabase>['db'];
type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export const TWO_STORE_UAT_ROLE_KEY = 'UAT_TWO_STORE_OPERATOR_V1';
export const TWO_STORE_UAT_PERMISSION_KEYS = [
  'catalog.edit',
  'inventory.adjust',
  'inventory.read',
  'inventory.receive',
  'inventory.stocktake',
  'stores.read',
] as const;

export type TwoStoreUatInput = {
  approvalCommentId: string;
  executionId: string;
  actorStaffAccountId: string;
  eastStoreId: string;
  southStoreId: string;
  eastLoginIdentifier: string;
  southLoginIdentifier: string;
  eastPassword?: string;
  southPassword?: string;
};

type AccountTarget = {
  storeId: string;
  loginIdentifier: string;
  password?: string;
  label: 'EAST' | 'SOUTH';
};

export type TwoStoreUatResult = {
  action: 'PROVISION' | 'RETIRE';
  executionId: string;
  approvalCommentId: string;
  roleKey: typeof TWO_STORE_UAT_ROLE_KEY;
  permissionKeys: readonly string[];
  accounts: Array<{
    id: string;
    loginIdentifier: string;
    storeId: string;
    enabled: boolean;
    sessionVersion: number;
  }>;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const loginPrefix = /^uat\.(east|south)\.[a-z0-9._-]+$/;

export function readTwoStoreUatInput(
  env: NodeJS.ProcessEnv,
  action: 'PROVISION' | 'RETIRE',
): TwoStoreUatInput {
  assertExecutionEnvironment(env);
  const input: TwoStoreUatInput = {
    approvalCommentId: required(
      env.TWO_STORE_UAT_APPROVAL_COMMENT_ID,
      'TWO_STORE_UAT_APPROVAL_COMMENT_ID',
    ),
    executionId: required(env.TWO_STORE_UAT_EXECUTION_ID, 'TWO_STORE_UAT_EXECUTION_ID'),
    actorStaffAccountId: required(env.TWO_STORE_UAT_ACTOR_STAFF_ID, 'TWO_STORE_UAT_ACTOR_STAFF_ID'),
    eastStoreId: required(env.TWO_STORE_UAT_EAST_STORE_ID, 'TWO_STORE_UAT_EAST_STORE_ID'),
    southStoreId: required(env.TWO_STORE_UAT_SOUTH_STORE_ID, 'TWO_STORE_UAT_SOUTH_STORE_ID'),
    eastLoginIdentifier: normalizeStaffLoginIdentifier(
      required(env.TWO_STORE_UAT_EAST_LOGIN, 'TWO_STORE_UAT_EAST_LOGIN'),
    ),
    southLoginIdentifier: normalizeStaffLoginIdentifier(
      required(env.TWO_STORE_UAT_SOUTH_LOGIN, 'TWO_STORE_UAT_SOUTH_LOGIN'),
    ),
    eastPassword:
      action === 'PROVISION'
        ? required(env.TWO_STORE_UAT_EAST_PASSWORD, 'TWO_STORE_UAT_EAST_PASSWORD')
        : undefined,
    southPassword:
      action === 'PROVISION'
        ? required(env.TWO_STORE_UAT_SOUTH_PASSWORD, 'TWO_STORE_UAT_SOUTH_PASSWORD')
        : undefined,
  };
  validateInput(input, action);
  return input;
}

export async function provisionTwoStoreUat(
  db: Database,
  input: TwoStoreUatInput,
): Promise<TwoStoreUatResult> {
  validateInput(input, 'PROVISION');
  const targets = accountTargets(input);
  const hasher = new ScryptPasswordHasher();
  const passwordHashes = await Promise.all(targets.map((target) => hasher.hash(target.password!)));

  return db.transaction(async (tx) => {
    await lock(tx);
    await validateActor(tx, input.actorStaffAccountId);
    await validateStores(tx, targets);
    await assertTargetsAbsent(tx, targets);

    const permissionRows = await tx
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions)
      .where(inArray(permissions.key, [...TWO_STORE_UAT_PERMISSION_KEYS]));
    const permissionByKey = new Map(permissionRows.map((row) => [row.key, row.id]));
    const missing = TWO_STORE_UAT_PERMISSION_KEYS.filter((key) => !permissionByKey.has(key));
    if (missing.length) throw new Error(`UAT_PERMISSION_MISSING:${missing.join(',')}`);

    const [role] = await tx
      .insert(roles)
      .values({
        key: TWO_STORE_UAT_ROLE_KEY,
        displayName: '双店 UAT 门店操作员',
        description: `One-shot synthetic UAT role; approval #${input.approvalCommentId}; execution ${input.executionId}`,
      })
      .returning({ id: roles.id });
    if (!role) throw new Error('UAT_ROLE_CREATE_FAILED');

    await tx.insert(rolePermissions).values(
      TWO_STORE_UAT_PERMISSION_KEYS.map((key) => ({
        roleId: role.id,
        permissionId: permissionByKey.get(key)!,
      })),
    );

    const accounts: TwoStoreUatResult['accounts'] = [];
    for (const [index, target] of targets.entries()) {
      const [account] = await tx
        .insert(staffAccounts)
        .values({
          loginIdentifier: target.loginIdentifier,
          passwordHash: passwordHashes[index]!,
          enabled: true,
        })
        .returning({ id: staffAccounts.id, sessionVersion: staffAccounts.sessionVersion });
      if (!account) throw new Error(`UAT_ACCOUNT_CREATE_FAILED:${target.label}`);
      await tx.insert(staffRoles).values({ staffAccountId: account.id, roleId: role.id });
      await tx.insert(staffDataScopes).values({
        staffAccountId: account.id,
        scopeType: 'STORE',
        scopeId: target.storeId,
      });
      await tx.insert(storeStaff).values({ storeId: target.storeId, staffAccountId: account.id });
      await tx.insert(auditLogs).values({
        actorStaffAccountId: input.actorStaffAccountId,
        actionKey: 'uat.two_store.account.provision',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: account.id,
        requestId: input.executionId,
        metadata: {
          approvalCommentId: input.approvalCommentId,
          roleKey: TWO_STORE_UAT_ROLE_KEY,
          storeId: target.storeId,
          storeLabel: target.label,
          permissionKeys: [...TWO_STORE_UAT_PERMISSION_KEYS],
          synthetic: true,
        },
      });
      accounts.push({
        id: account.id,
        loginIdentifier: target.loginIdentifier,
        storeId: target.storeId,
        enabled: true,
        sessionVersion: account.sessionVersion,
      });
    }

    return result('PROVISION', input, accounts);
  });
}

export async function retireTwoStoreUat(
  db: Database,
  input: TwoStoreUatInput,
): Promise<TwoStoreUatResult> {
  validateInput(input, 'RETIRE');
  const targets = accountTargets(input);

  return db.transaction(async (tx) => {
    await lock(tx);
    await validateActor(tx, input.actorStaffAccountId);
    const [role] = await tx
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY))
      .limit(1);
    if (!role) throw new Error('UAT_ROLE_NOT_FOUND');
    await validateRolePermissions(tx, role.id);

    const accounts: TwoStoreUatResult['accounts'] = [];
    for (const target of targets) {
      const [account] = await tx
        .select({
          id: staffAccounts.id,
          enabled: staffAccounts.enabled,
          sessionVersion: staffAccounts.sessionVersion,
        })
        .from(staffAccounts)
        .where(eq(staffAccounts.loginIdentifier, target.loginIdentifier))
        .limit(1);
      if (!account) throw new Error(`UAT_ACCOUNT_NOT_FOUND:${target.label}`);
      await validateExactAccountBinding(tx, account.id, role.id, target.storeId);

      const [updated] = await tx
        .update(staffAccounts)
        .set({
          enabled: false,
          sessionVersion: sql`${staffAccounts.sessionVersion} + 1`,
          updatedAt: new Date(),
        })
        .where(and(eq(staffAccounts.id, account.id), eq(staffAccounts.enabled, true)))
        .returning({ sessionVersion: staffAccounts.sessionVersion });
      const sessionVersion = updated?.sessionVersion ?? account.sessionVersion;
      await tx.insert(auditLogs).values({
        actorStaffAccountId: input.actorStaffAccountId,
        actionKey: 'uat.two_store.account.retire',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: account.id,
        requestId: input.executionId,
        metadata: {
          approvalCommentId: input.approvalCommentId,
          roleKey: TWO_STORE_UAT_ROLE_KEY,
          storeId: target.storeId,
          storeLabel: target.label,
          sessionRevokedByVersionRotation: Boolean(updated),
          synthetic: true,
        },
      });
      accounts.push({
        id: account.id,
        loginIdentifier: target.loginIdentifier,
        storeId: target.storeId,
        enabled: false,
        sessionVersion,
      });
    }

    return result('RETIRE', input, accounts);
  });
}

function result(
  action: TwoStoreUatResult['action'],
  input: TwoStoreUatInput,
  accounts: TwoStoreUatResult['accounts'],
): TwoStoreUatResult {
  return {
    action,
    executionId: input.executionId,
    approvalCommentId: input.approvalCommentId,
    roleKey: TWO_STORE_UAT_ROLE_KEY,
    permissionKeys: TWO_STORE_UAT_PERMISSION_KEYS,
    accounts,
  };
}

function accountTargets(input: TwoStoreUatInput): AccountTarget[] {
  return [
    {
      label: 'EAST',
      storeId: input.eastStoreId,
      loginIdentifier: normalizeStaffLoginIdentifier(input.eastLoginIdentifier),
      password: input.eastPassword,
    },
    {
      label: 'SOUTH',
      storeId: input.southStoreId,
      loginIdentifier: normalizeStaffLoginIdentifier(input.southLoginIdentifier),
      password: input.southPassword,
    },
  ];
}

function validateInput(input: TwoStoreUatInput, action: 'PROVISION' | 'RETIRE') {
  if (!/^\d+$/.test(input.approvalCommentId)) throw new Error('UAT_APPROVAL_COMMENT_ID_INVALID');
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(input.executionId))
    throw new Error('UAT_EXECUTION_ID_INVALID');
  for (const [name, value] of [
    ['actor', input.actorStaffAccountId],
    ['east', input.eastStoreId],
    ['south', input.southStoreId],
  ] as const) {
    if (!uuid.test(value)) throw new Error(`UAT_${name.toUpperCase()}_ID_INVALID`);
  }
  if (input.eastStoreId === input.southStoreId) throw new Error('UAT_STORES_MUST_DIFFER');
  if (
    !loginPrefix.test(input.eastLoginIdentifier) ||
    !input.eastLoginIdentifier.startsWith('uat.east.')
  ) {
    throw new Error('UAT_EAST_LOGIN_INVALID');
  }
  if (
    !loginPrefix.test(input.southLoginIdentifier) ||
    !input.southLoginIdentifier.startsWith('uat.south.')
  ) {
    throw new Error('UAT_SOUTH_LOGIN_INVALID');
  }
  if (input.eastLoginIdentifier === input.southLoginIdentifier)
    throw new Error('UAT_LOGINS_MUST_DIFFER');
  if (action === 'PROVISION') {
    for (const [name, password] of [
      ['EAST', input.eastPassword],
      ['SOUTH', input.southPassword],
    ] as const) {
      if (!password || password.length < 12 || password.length > 128) {
        throw new Error(`UAT_${name}_PASSWORD_INVALID`);
      }
    }
  }
}

function assertExecutionEnvironment(env: NodeJS.ProcessEnv) {
  if (env.TWO_STORE_UAT_EXECUTION_ENABLED !== 'true')
    throw new Error('TWO_STORE_UAT_EXECUTION_DISABLED');
  if (env.APP_ENV !== 'staging') throw new Error('TWO_STORE_UAT_STAGING_ONLY');
  const databaseUrl = required(env.DATABASE_URL, 'DATABASE_URL');
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname)) {
    throw new Error('TWO_STORE_UAT_DATABASE_MUST_USE_LOOPBACK_TUNNEL');
  }
  const expectedDatabase = required(
    env.TWO_STORE_UAT_EXPECTED_DATABASE,
    'TWO_STORE_UAT_EXPECTED_DATABASE',
  );
  if (decodeURIComponent(parsed.pathname.replace(/^\//, '')) !== expectedDatabase) {
    throw new Error('TWO_STORE_UAT_DATABASE_NAME_MISMATCH');
  }
}

function required(value: string | undefined, name: string): string {
  const normalized = value?.trim();
  if (!normalized) throw new Error(`${name}_REQUIRED`);
  return normalized;
}

async function lock(tx: Transaction) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('xiaohai.staff-rbac-admin'))`);
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext('xiaohai.two-store-uat-bootstrap.v1'))`,
  );
}

async function validateActor(tx: Transaction, actorId: string) {
  const [actor] = await tx
    .select({ id: staffAccounts.id, enabled: staffAccounts.enabled })
    .from(staffAccounts)
    .where(eq(staffAccounts.id, actorId))
    .limit(1);
  if (!actor?.enabled) throw new Error('UAT_ACTOR_NOT_ENABLED');
  const globalScope = await tx
    .select({ id: staffDataScopes.id })
    .from(staffDataScopes)
    .where(
      and(
        eq(staffDataScopes.staffAccountId, actorId),
        eq(staffDataScopes.scopeType, 'GLOBAL'),
        sql`${staffDataScopes.scopeId} is null`,
      ),
    )
    .limit(1);
  if (globalScope.length !== 1) throw new Error('UAT_ACTOR_GLOBAL_REQUIRED');
  const actorPermissions = await tx
    .select({ key: permissions.key })
    .from(staffRoles)
    .innerJoin(rolePermissions, eq(staffRoles.roleId, rolePermissions.roleId))
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(staffRoles.staffAccountId, actorId));
  if (!actorPermissions.some((permission) => permission.key === 'staff.manage')) {
    throw new Error('UAT_ACTOR_STAFF_MANAGE_REQUIRED');
  }
}

async function validateStores(tx: Transaction, targets: AccountTarget[]) {
  const rows = await tx
    .select({ id: stores.id, status: stores.operationalStatus })
    .from(stores)
    .where(
      inArray(
        stores.id,
        targets.map((target) => target.storeId),
      ),
    );
  if (rows.length !== targets.length) throw new Error('UAT_STORE_NOT_FOUND');
  if (rows.some((store) => store.status !== 'ACTIVE')) throw new Error('UAT_STORE_NOT_ACTIVE');
}

async function assertTargetsAbsent(tx: Transaction, targets: AccountTarget[]) {
  const existingRole = await tx
    .select({ id: roles.id })
    .from(roles)
    .where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY))
    .limit(1);
  if (existingRole.length) throw new Error('UAT_ROLE_ALREADY_EXISTS');
  const existingAccounts = await tx
    .select({ loginIdentifier: staffAccounts.loginIdentifier })
    .from(staffAccounts)
    .where(
      inArray(
        staffAccounts.loginIdentifier,
        targets.map((target) => target.loginIdentifier),
      ),
    );
  if (existingAccounts.length) throw new Error('UAT_ACCOUNT_ALREADY_EXISTS');
}

async function validateRolePermissions(tx: Transaction, roleId: string) {
  const rows = await tx
    .select({ key: permissions.key })
    .from(rolePermissions)
    .innerJoin(permissions, eq(rolePermissions.permissionId, permissions.id))
    .where(eq(rolePermissions.roleId, roleId));
  const actual = [...new Set(rows.map((row) => row.key))].sort();
  const expected = [...TWO_STORE_UAT_PERMISSION_KEYS].sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error('UAT_ROLE_PERMISSIONS_CHANGED');
}

async function validateExactAccountBinding(
  tx: Transaction,
  accountId: string,
  roleId: string,
  storeId: string,
) {
  const [accountRoles, scopes, links] = await Promise.all([
    tx
      .select({ roleId: staffRoles.roleId })
      .from(staffRoles)
      .where(eq(staffRoles.staffAccountId, accountId)),
    tx
      .select({ type: staffDataScopes.scopeType, id: staffDataScopes.scopeId })
      .from(staffDataScopes)
      .where(eq(staffDataScopes.staffAccountId, accountId)),
    tx
      .select({ storeId: storeStaff.storeId })
      .from(storeStaff)
      .where(eq(storeStaff.staffAccountId, accountId)),
  ]);
  if (accountRoles.length !== 1 || accountRoles[0]?.roleId !== roleId)
    throw new Error('UAT_ACCOUNT_ROLE_CHANGED');
  if (scopes.length !== 1 || scopes[0]?.type !== 'STORE' || scopes[0]?.id !== storeId) {
    throw new Error('UAT_ACCOUNT_SCOPE_CHANGED');
  }
  if (links.length !== 1 || links[0]?.storeId !== storeId)
    throw new Error('UAT_ACCOUNT_STORE_LINK_CHANGED');
}

async function main() {
  const action = process.env.TWO_STORE_UAT_ACTION;
  if (action !== 'PROVISION' && action !== 'RETIRE')
    throw new Error('TWO_STORE_UAT_ACTION_INVALID');
  const input = readTwoStoreUatInput(process.env, action);
  const { db, pool } = createDatabase(process.env);
  try {
    const resultValue =
      action === 'PROVISION'
        ? await provisionTwoStoreUat(db, input)
        : await retireTwoStoreUat(db, input);
    process.stdout.write(`${JSON.stringify(resultValue, null, 2)}\n`);
  } finally {
    await pool.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : 'TWO_STORE_UAT_FAILED'}\n`);
    process.exitCode = 1;
  });
}
