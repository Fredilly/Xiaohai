import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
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

export type TwoStoreUatAction = 'PROVISION' | 'RETIRE' | 'EMERGENCY_RETIRE';

type ApprovedStoreIdentity = {
  id: string;
  code: string;
  name: string;
  regionId: string;
  franchiseeId: string | null;
  createdAt: string;
};

type TwoStoreUatAuthorization = {
  schemaVersion: 1;
  approvalRepository: 'Fredilly/Xiaohai';
  approvalIssueNumber: 208;
  approvalOwnerLogin: 'Fredilly';
  approvalCommentId: string;
  approvalGrantedAtEpochSeconds: number;
  executionId: string;
  environment: 'staging';
  databaseName: string;
  tunnelIdentity: string;
  notBeforeEpochSeconds: number;
  provisionDeadlineEpochSeconds: number;
  actorStaffAccountId: string;
  eastStore: ApprovedStoreIdentity;
  southStore: ApprovedStoreIdentity;
  eastLoginIdentifier: string;
  southLoginIdentifier: string;
};

export type TwoStoreUatInput = {
  approvalCommentId: string;
  executionId: string;
  actorStaffAccountId: string;
  eastStoreId: string;
  southStoreId: string;
  eastLoginIdentifier: string;
  southLoginIdentifier: string;
  authorizationDigest: string;
  approvalGrantedAtEpochSeconds: number;
  notBeforeEpochSeconds: number;
  provisionDeadlineEpochSeconds: number;
  databaseName: string;
  tunnelIdentity: string;
  eastStoreIdentity: ApprovedStoreIdentity;
  southStoreIdentity: ApprovedStoreIdentity;
  eastAccountId?: string;
  southAccountId?: string;
  eastPassword?: string;
  southPassword?: string;
};

type AccountTarget = {
  storeId: string;
  loginIdentifier: string;
  password?: string;
  accountId?: string;
  identity: ApprovedStoreIdentity;
  label: 'EAST' | 'SOUTH';
};

export type TwoStoreUatResult = {
  action: TwoStoreUatAction;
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
  action: TwoStoreUatAction,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): TwoStoreUatInput {
  const { authorization, digest } = readTrustedAuthorization(env);
  assertExecutionEnvironment(env, authorization);
  const input: TwoStoreUatInput = {
    approvalCommentId: authorization.approvalCommentId,
    executionId: authorization.executionId,
    actorStaffAccountId: authorization.actorStaffAccountId,
    eastStoreId: authorization.eastStore.id,
    southStoreId: authorization.southStore.id,
    eastLoginIdentifier: normalizeStaffLoginIdentifier(authorization.eastLoginIdentifier),
    southLoginIdentifier: normalizeStaffLoginIdentifier(authorization.southLoginIdentifier),
    authorizationDigest: digest,
    approvalGrantedAtEpochSeconds: authorization.approvalGrantedAtEpochSeconds,
    notBeforeEpochSeconds: authorization.notBeforeEpochSeconds,
    provisionDeadlineEpochSeconds: authorization.provisionDeadlineEpochSeconds,
    databaseName: authorization.databaseName,
    tunnelIdentity: authorization.tunnelIdentity,
    eastStoreIdentity: authorization.eastStore,
    southStoreIdentity: authorization.southStore,
    eastAccountId:
      action === 'PROVISION'
        ? undefined
        : required(env.TWO_STORE_UAT_EAST_ACCOUNT_ID, 'TWO_STORE_UAT_EAST_ACCOUNT_ID'),
    southAccountId:
      action === 'PROVISION'
        ? undefined
        : required(env.TWO_STORE_UAT_SOUTH_ACCOUNT_ID, 'TWO_STORE_UAT_SOUTH_ACCOUNT_ID'),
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
  if (action === 'PROVISION') assertProvisionWindow(input, nowEpochSeconds);
  return input;
}

export async function provisionTwoStoreUat(
  db: Database,
  input: TwoStoreUatInput,
  nowEpochSeconds = Math.floor(Date.now() / 1000),
): Promise<TwoStoreUatResult> {
  validateInput(input, 'PROVISION');
  assertProvisionWindow(input, nowEpochSeconds);
  const targets = accountTargets(input);
  const hasher = new ScryptPasswordHasher();
  const passwordHashes = await Promise.all(targets.map((target) => hasher.hash(target.password!)));

  return db.transaction(async (tx) => {
    await lock(tx);
    assertProvisionWindow(input, Math.floor(Date.now() / 1000));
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
          approvalGrantedAtEpochSeconds: input.approvalGrantedAtEpochSeconds,
          authorizationDigest: input.authorizationDigest,
          executionId: input.executionId,
          roleKey: TWO_STORE_UAT_ROLE_KEY,
          storeId: target.storeId,
          storeLabel: target.label,
          storeCode: target.identity.code,
          loginIdentifier: target.loginIdentifier,
          provisionDeadlineEpochSeconds: input.provisionDeadlineEpochSeconds,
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
  action: 'RETIRE' | 'EMERGENCY_RETIRE' = 'RETIRE',
): Promise<TwoStoreUatResult> {
  validateInput(input, action);
  const targets = accountTargets(input);

  return db.transaction(async (tx) => {
    await lock(tx);
    let roleId: string | null = null;
    if (action === 'RETIRE') {
      await validateActor(tx, input.actorStaffAccountId);
      const [role] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY))
        .limit(1);
      if (!role) throw new Error('UAT_ROLE_NOT_FOUND');
      roleId = role.id;
      await validateRolePermissions(tx, role.id);
    }

    const accounts: TwoStoreUatResult['accounts'] = [];
    for (const target of targets) {
      const [account] = await tx
        .select({
          id: staffAccounts.id,
          enabled: staffAccounts.enabled,
          sessionVersion: staffAccounts.sessionVersion,
        })
        .from(staffAccounts)
        .where(
          and(
            eq(staffAccounts.id, target.accountId!),
            eq(staffAccounts.loginIdentifier, target.loginIdentifier),
          ),
        )
        .limit(1);
      if (!account) throw new Error(`UAT_ACCOUNT_NOT_FOUND:${target.label}`);
      await validateOriginalProvisionAudit(tx, input, target, account.id);
      if (action === 'RETIRE') {
        await validateExactAccountBinding(tx, account.id, roleId!, target.storeId);
      }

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
        actionKey:
          action === 'EMERGENCY_RETIRE'
            ? 'uat.two_store.account.emergency_retire'
            : 'uat.two_store.account.retire',
        resourceType: 'STAFF_ACCOUNT',
        resourceId: account.id,
        requestId: input.executionId,
        metadata: {
          approvalCommentId: input.approvalCommentId,
          authorizationDigest: input.authorizationDigest,
          executionId: input.executionId,
          roleKey: TWO_STORE_UAT_ROLE_KEY,
          storeId: target.storeId,
          storeLabel: target.label,
          sessionRevokedByVersionRotation: Boolean(updated),
          emergency: action === 'EMERGENCY_RETIRE',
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

    return result(action, input, accounts);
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
      accountId: input.eastAccountId,
      identity: input.eastStoreIdentity,
    },
    {
      label: 'SOUTH',
      storeId: input.southStoreId,
      loginIdentifier: normalizeStaffLoginIdentifier(input.southLoginIdentifier),
      password: input.southPassword,
      accountId: input.southAccountId,
      identity: input.southStoreIdentity,
    },
  ];
}

function validateInput(input: TwoStoreUatInput, action: TwoStoreUatAction) {
  if (!/^\d+$/.test(input.approvalCommentId)) throw new Error('UAT_APPROVAL_COMMENT_ID_INVALID');
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(input.executionId))
    throw new Error('UAT_EXECUTION_ID_INVALID');
  if (!/^[a-f0-9]{64}$/.test(input.authorizationDigest))
    throw new Error('UAT_AUTHORIZATION_DIGEST_INVALID');
  for (const field of [
    input.approvalGrantedAtEpochSeconds,
    input.notBeforeEpochSeconds,
    input.provisionDeadlineEpochSeconds,
  ]) {
    if (!Number.isSafeInteger(field) || field <= 0)
      throw new Error('UAT_AUTHORIZATION_TIME_INVALID');
  }
  if (
    input.notBeforeEpochSeconds < input.approvalGrantedAtEpochSeconds ||
    input.provisionDeadlineEpochSeconds <= input.notBeforeEpochSeconds ||
    input.provisionDeadlineEpochSeconds > input.approvalGrantedAtEpochSeconds + 86_400
  ) {
    throw new Error('UAT_AUTHORIZATION_WINDOW_INVALID');
  }
  for (const [name, value] of [
    ['actor', input.actorStaffAccountId],
    ['east', input.eastStoreId],
    ['south', input.southStoreId],
  ] as const) {
    if (!uuid.test(value)) throw new Error(`UAT_${name.toUpperCase()}_ID_INVALID`);
  }
  if (input.eastStoreId === input.southStoreId) throw new Error('UAT_STORES_MUST_DIFFER');
  if (
    input.eastStoreIdentity.id !== input.eastStoreId ||
    input.southStoreIdentity.id !== input.southStoreId
  ) {
    throw new Error('UAT_STORE_AUTHORIZATION_ID_MISMATCH');
  }
  validateApprovedStore(input.eastStoreIdentity, 'EAST');
  validateApprovedStore(input.southStoreIdentity, 'SOUTH');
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
  } else {
    if (!input.eastAccountId || !uuid.test(input.eastAccountId))
      throw new Error('UAT_EAST_ACCOUNT_ID_INVALID');
    if (!input.southAccountId || !uuid.test(input.southAccountId))
      throw new Error('UAT_SOUTH_ACCOUNT_ID_INVALID');
    if (input.eastAccountId === input.southAccountId) throw new Error('UAT_ACCOUNTS_MUST_DIFFER');
  }
}

function assertExecutionEnvironment(
  env: NodeJS.ProcessEnv,
  authorization: TwoStoreUatAuthorization,
) {
  if (env.TWO_STORE_UAT_EXECUTION_ENABLED !== 'true')
    throw new Error('TWO_STORE_UAT_EXECUTION_DISABLED');
  if (env.APP_ENV !== authorization.environment || authorization.environment !== 'staging')
    throw new Error('TWO_STORE_UAT_STAGING_ONLY');
  const databaseUrl = required(env.DATABASE_URL, 'DATABASE_URL');
  const parsed = new URL(databaseUrl);
  if (!['127.0.0.1', 'localhost', '::1', '[::1]'].includes(parsed.hostname)) {
    throw new Error('TWO_STORE_UAT_DATABASE_MUST_USE_LOOPBACK_TUNNEL');
  }
  if (decodeURIComponent(parsed.pathname.replace(/^\//, '')) !== authorization.databaseName) {
    throw new Error('TWO_STORE_UAT_DATABASE_NAME_MISMATCH');
  }
  if (
    required(env.TWO_STORE_UAT_TUNNEL_IDENTITY, 'TWO_STORE_UAT_TUNNEL_IDENTITY') !==
    authorization.tunnelIdentity
  ) {
    throw new Error('TWO_STORE_UAT_TUNNEL_IDENTITY_MISMATCH');
  }
}

function readTrustedAuthorization(env: NodeJS.ProcessEnv): {
  authorization: TwoStoreUatAuthorization;
  digest: string;
} {
  const encoded = required(
    env.TWO_STORE_UAT_AUTHORIZATION_BASE64URL,
    'TWO_STORE_UAT_AUTHORIZATION_BASE64URL',
  );
  const suppliedMac = required(
    env.TWO_STORE_UAT_AUTHORIZATION_HMAC_SHA256,
    'TWO_STORE_UAT_AUTHORIZATION_HMAC_SHA256',
  ).toLowerCase();
  const keyBase64 = required(
    env.TWO_STORE_UAT_AUTHORIZATION_HMAC_KEY_BASE64,
    'TWO_STORE_UAT_AUTHORIZATION_HMAC_KEY_BASE64',
  );
  if (!/^[A-Za-z0-9_-]+$/.test(encoded) || !/^[a-f0-9]{64}$/.test(suppliedMac)) {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_INVALID');
  }
  const key = Buffer.from(keyBase64, 'base64');
  if (
    key.length < 32 ||
    key.toString('base64').replace(/=+$/, '') !== keyBase64.replace(/=+$/, '')
  ) {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_KEY_INVALID');
  }
  const expectedMac = createHmac('sha256', key).update(encoded, 'utf8').digest();
  const actualMac = Buffer.from(suppliedMac, 'hex');
  if (actualMac.length !== expectedMac.length || !timingSafeEqual(actualMac, expectedMac)) {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_SIGNATURE_INVALID');
  }
  let authorization: TwoStoreUatAuthorization;
  try {
    const decoded = Buffer.from(encoded, 'base64url');
    if (decoded.toString('base64url') !== encoded) {
      throw new Error('non-canonical authorization');
    }
    authorization = JSON.parse(decoded.toString('utf8')) as TwoStoreUatAuthorization;
  } catch {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_INVALID');
  }
  validateAuthorization(authorization);
  return {
    authorization,
    digest: createHash('sha256').update(encoded, 'utf8').digest('hex'),
  };
}

function validateAuthorization(value: TwoStoreUatAuthorization) {
  if (
    !value ||
    typeof value !== 'object' ||
    value.schemaVersion !== 1 ||
    value.approvalRepository !== 'Fredilly/Xiaohai' ||
    value.approvalIssueNumber !== 208 ||
    value.approvalOwnerLogin !== 'Fredilly' ||
    value.environment !== 'staging'
  ) {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_SCOPE_INVALID');
  }
  if (!/^\d+$/.test(value.approvalCommentId))
    throw new Error('TWO_STORE_UAT_APPROVAL_COMMENT_ID_INVALID');
  if (!/^[A-Za-z0-9._:-]{8,120}$/.test(value.executionId))
    throw new Error('TWO_STORE_UAT_EXECUTION_ID_INVALID');
  if (!uuid.test(value.actorStaffAccountId)) throw new Error('UAT_ACTOR_ID_INVALID');
  if (!/^[a-zA-Z0-9_]{1,63}$/.test(value.databaseName))
    throw new Error('TWO_STORE_UAT_DATABASE_NAME_INVALID');
  if (!/^ssh-hostkey-sha256:[A-Za-z0-9+/=]{20,160}$/.test(value.tunnelIdentity)) {
    throw new Error('TWO_STORE_UAT_TUNNEL_IDENTITY_INVALID');
  }
  for (const field of [
    value.approvalGrantedAtEpochSeconds,
    value.notBeforeEpochSeconds,
    value.provisionDeadlineEpochSeconds,
  ]) {
    if (!Number.isSafeInteger(field) || field <= 0)
      throw new Error('TWO_STORE_UAT_AUTHORIZATION_TIME_INVALID');
  }
  if (
    value.notBeforeEpochSeconds < value.approvalGrantedAtEpochSeconds ||
    value.provisionDeadlineEpochSeconds <= value.notBeforeEpochSeconds ||
    value.provisionDeadlineEpochSeconds > value.approvalGrantedAtEpochSeconds + 86_400
  ) {
    throw new Error('TWO_STORE_UAT_AUTHORIZATION_WINDOW_INVALID');
  }
  validateApprovedStore(value.eastStore, 'EAST');
  validateApprovedStore(value.southStore, 'SOUTH');
  if (value.eastStore.id === value.southStore.id) throw new Error('UAT_STORES_MUST_DIFFER');
}

function validateApprovedStore(value: ApprovedStoreIdentity, label: 'EAST' | 'SOUTH') {
  if (
    !value ||
    !uuid.test(value.id) ||
    !uuid.test(value.regionId) ||
    (value.franchiseeId !== null && !uuid.test(value.franchiseeId)) ||
    !value.code?.startsWith(`TEST-UAT-${label}-`) ||
    !value.name?.includes('TEST/UAT') ||
    !Number.isFinite(Date.parse(value.createdAt)) ||
    new Date(value.createdAt).toISOString() !== value.createdAt
  ) {
    throw new Error(`UAT_${label}_STORE_IDENTITY_INVALID`);
  }
}

function assertProvisionWindow(input: TwoStoreUatInput, nowEpochSeconds: number) {
  if (!Number.isSafeInteger(nowEpochSeconds)) throw new Error('UAT_CURRENT_TIME_INVALID');
  if (nowEpochSeconds < input.notBeforeEpochSeconds) throw new Error('UAT_WINDOW_NOT_STARTED');
  if (nowEpochSeconds >= input.provisionDeadlineEpochSeconds) throw new Error('UAT_WINDOW_EXPIRED');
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
    .select({
      id: stores.id,
      code: stores.code,
      name: stores.name,
      regionId: stores.regionId,
      franchiseeId: stores.franchiseeId,
      createdAt: stores.createdAt,
      status: stores.operationalStatus,
    })
    .from(stores)
    .where(
      inArray(
        stores.id,
        targets.map((target) => target.storeId),
      ),
    );
  if (rows.length !== targets.length) throw new Error('UAT_STORE_NOT_FOUND');
  if (rows.some((store) => store.status !== 'ACTIVE')) throw new Error('UAT_STORE_NOT_ACTIVE');
  for (const target of targets) {
    const row = rows.find((candidate) => candidate.id === target.storeId);
    const expected = target.identity;
    if (
      !row ||
      row.code !== expected.code ||
      row.name !== expected.name ||
      row.regionId !== expected.regionId ||
      row.franchiseeId !== expected.franchiseeId ||
      row.createdAt.toISOString() !== expected.createdAt
    ) {
      throw new Error(`UAT_${target.label}_STORE_IDENTITY_MISMATCH`);
    }
  }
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

async function validateOriginalProvisionAudit(
  tx: Transaction,
  input: TwoStoreUatInput,
  target: AccountTarget,
  accountId: string,
) {
  const rows = await tx
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.actorStaffAccountId, input.actorStaffAccountId),
        eq(auditLogs.actionKey, 'uat.two_store.account.provision'),
        eq(auditLogs.resourceType, 'STAFF_ACCOUNT'),
        eq(auditLogs.resourceId, accountId),
        eq(auditLogs.requestId, input.executionId),
        sql`${auditLogs.metadata}->>'approvalCommentId' = ${input.approvalCommentId}`,
        sql`${auditLogs.metadata}->>'authorizationDigest' = ${input.authorizationDigest}`,
        sql`${auditLogs.metadata}->>'executionId' = ${input.executionId}`,
        sql`${auditLogs.metadata}->>'storeId' = ${target.storeId}`,
        sql`${auditLogs.metadata}->>'storeLabel' = ${target.label}`,
        sql`${auditLogs.metadata}->>'loginIdentifier' = ${target.loginIdentifier}`,
        sql`${auditLogs.metadata}->>'synthetic' = 'true'`,
      ),
    );
  if (rows.length !== 1) throw new Error(`UAT_PROVISION_AUDIT_MISMATCH:${target.label}`);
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

export async function runTwoStoreUatWindow(
  db: Database,
  input: TwoStoreUatInput,
  options: {
    nowEpochSeconds?: () => number;
    sleep?: (milliseconds: number) => Promise<void>;
    onProvisioned?: (resultValue: TwoStoreUatResult) => void;
  } = {},
) {
  const now = options.nowEpochSeconds ?? (() => Math.floor(Date.now() / 1000));
  const sleep = options.sleep ?? waitForCleanupDeadline;
  const provisioned = await provisionTwoStoreUat(db, input, now());
  const retirementInput: TwoStoreUatInput = {
    ...input,
    eastPassword: undefined,
    southPassword: undefined,
    eastAccountId: provisioned.accounts.find((account) => account.storeId === input.eastStoreId)
      ?.id,
    southAccountId: provisioned.accounts.find((account) => account.storeId === input.southStoreId)
      ?.id,
  };
  let retired: TwoStoreUatResult | undefined;
  try {
    options.onProvisioned?.(provisioned);
    const milliseconds = Math.max(0, input.provisionDeadlineEpochSeconds - now()) * 1000;
    await sleep(milliseconds);
  } finally {
    retired = await retireTwoStoreUat(db, retirementInput, 'EMERGENCY_RETIRE');
  }
  return { provisioned, retired };
}

function waitForCleanupDeadline(milliseconds: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
      if (error) reject(error);
      else resolve();
    };
    const interrupt = () => finish(new Error('UAT_WINDOW_INTERRUPTED'));
    const terminate = () => finish(new Error('UAT_WINDOW_TERMINATED'));
    const timer = setTimeout(() => finish(), milliseconds);
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', terminate);
  });
}

async function main() {
  const action = process.env.TWO_STORE_UAT_ACTION;
  if (action !== 'PROVISION' && action !== 'RETIRE' && action !== 'EMERGENCY_RETIRE')
    throw new Error('TWO_STORE_UAT_ACTION_INVALID');
  const input = readTwoStoreUatInput(process.env, action);
  const { db, pool } = createDatabase(process.env);
  try {
    if (action === 'PROVISION') {
      const completed = await runTwoStoreUatWindow(db, input, {
        onProvisioned: (resultValue) =>
          process.stdout.write(`${JSON.stringify(resultValue, null, 2)}\n`),
      });
      process.stdout.write(`${JSON.stringify(completed.retired, null, 2)}\n`);
    } else {
      const resultValue = await retireTwoStoreUat(db, input, action);
      process.stdout.write(`${JSON.stringify(resultValue, null, 2)}\n`);
    }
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
