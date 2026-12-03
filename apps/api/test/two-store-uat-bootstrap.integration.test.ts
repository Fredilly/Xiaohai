import { createHmac, randomUUID } from 'node:crypto';
import { eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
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
import {
  provisionTwoStoreUat,
  readTwoStoreUatInput,
  retireTwoStoreUat,
  runTwoStoreUatWindow,
  TWO_STORE_UAT_PERMISSION_KEYS,
  TWO_STORE_UAT_ROLE_KEY,
  type TwoStoreUatInput,
  type TwoStoreUatResult,
} from '../src/operations/two-store-uat-bootstrap.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';

const owned = createOwnedIntegrationDatabase(process.env);
const suite = owned ? describe : describe.skip;
const referenceNow = Math.floor(Date.now() / 1000);
const approvalGrantedAt = referenceNow - 60;
const notBefore = referenceNow - 30;
const deadline = referenceNow + 3600;
const storeCreatedAt = '2026-12-02T04:00:00.000Z';
const tunnelIdentity = 'ssh-hostkey-sha256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

suite('two-store UAT one-shot bootstrap', () => {
  const actorId = randomUUID();
  const regionId = randomUUID();
  const eastStoreId = randomUUID();
  const southStoreId = randomUUID();
  const eastStoreIdentity = {
    id: eastStoreId,
    code: 'TEST-UAT-EAST-20261203',
    name: 'TEST/UAT East',
    regionId,
    franchiseeId: null,
    createdAt: storeCreatedAt,
  };
  const southStoreIdentity = {
    id: southStoreId,
    code: 'TEST-UAT-SOUTH-20261203',
    name: 'TEST/UAT South',
    regionId,
    franchiseeId: null,
    createdAt: storeCreatedAt,
  };
  const input: TwoStoreUatInput = {
    approvalCommentId: '7367127301',
    executionId: 'isolated-test-20261203',
    actorStaffAccountId: actorId,
    eastStoreId,
    southStoreId,
    eastLoginIdentifier: 'uat.east.20261203',
    southLoginIdentifier: 'uat.south.20261203',
    authorizationDigest: 'a'.repeat(64),
    approvalGrantedAtEpochSeconds: approvalGrantedAt,
    notBeforeEpochSeconds: notBefore,
    provisionDeadlineEpochSeconds: deadline,
    databaseName: 'xiaohai_test',
    tunnelIdentity,
    eastStoreIdentity,
    southStoreIdentity,
    eastPassword: 'East-Isolated-Only-2026',
    southPassword: 'South-Isolated-Only-2026',
  };
  let provisioned: TwoStoreUatResult | undefined;

  beforeAll(async () => {
    await owned!.start();
    const db = owned!.database.db;
    await db.insert(regions).values({
      id: regionId,
      code: 'UAT-R',
      name: 'UAT Region',
      countryCode: 'CN',
      countryName: 'China',
    });
    await db.insert(stores).values([
      {
        ...eastStoreIdentity,
        createdAt: new Date(storeCreatedAt),
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Synthetic East',
        latitude: 30,
        longitude: 104,
      },
      {
        ...southStoreIdentity,
        createdAt: new Date(storeCreatedAt),
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Synthetic South',
        latitude: 30.1,
        longitude: 104.1,
      },
    ]);
    await db.insert(staffAccounts).values({
      id: actorId,
      loginIdentifier: 'isolated.bootstrap.actor',
      passwordHash: 'not-used-by-isolated-test',
      enabled: true,
    });
    const permissionKeys = ['staff.manage', ...TWO_STORE_UAT_PERMISSION_KEYS];
    await db
      .insert(permissions)
      .values(permissionKeys.map((key) => ({ key, displayName: key })))
      .onConflictDoNothing({ target: permissions.key });
    const permissionRows = await db
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions)
      .where(inArray(permissions.key, permissionKeys));
    const staffManage = permissionRows.find((row) => row.key === 'staff.manage')!;
    const [actorRole] = await db
      .insert(roles)
      .values({ key: 'ISOLATED_BOOTSTRAP_ACTOR', displayName: 'Isolated bootstrap actor' })
      .returning({ id: roles.id });
    await db
      .insert(rolePermissions)
      .values({ roleId: actorRole!.id, permissionId: staffManage.id });
    await db.insert(staffRoles).values({ staffAccountId: actorId, roleId: actorRole!.id });
  });

  afterAll(async () => {
    await owned!.stop();
  });

  it('fails closed without GLOBAL and rolls the transaction back', async () => {
    await expect(provisionTwoStoreUat(owned!.database.db, input, referenceNow)).rejects.toThrow(
      'UAT_ACTOR_GLOBAL_REQUIRED',
    );
    expect(
      await owned!.database.db.select().from(roles).where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY)),
    ).toHaveLength(0);
  });

  it('rejects an ACTIVE store whose approved TEST/UAT identity does not match', async () => {
    await owned!.database.db.insert(staffDataScopes).values({
      staffAccountId: actorId,
      scopeType: 'GLOBAL',
      scopeId: null,
    });
    await expect(
      provisionTwoStoreUat(
        owned!.database.db,
        {
          ...input,
          eastStoreIdentity: { ...eastStoreIdentity, code: 'TEST-UAT-EAST-WRONG' },
        },
        referenceNow,
      ),
    ).rejects.toThrow('UAT_EAST_STORE_IDENTITY_MISMATCH');
    expect(
      await owned!.database.db.select().from(roles).where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY)),
    ).toHaveLength(0);
  });

  it('automatically retires both exact accounts when the bounded runner fails', async () => {
    await expect(
      runTwoStoreUatWindow(owned!.database.db, input, {
        nowEpochSeconds: () => referenceNow,
        sleep: () => Promise.reject(new Error('SYNTHETIC_UAT_FAILURE')),
        onProvisioned: (resultValue) => {
          provisioned = resultValue;
        },
      }),
    ).rejects.toThrow('SYNTHETIC_UAT_FAILURE');
    expect(provisioned?.accounts).toHaveLength(2);
    const accountIds = provisioned!.accounts.map((account) => account.id);
    const stored = await owned!.database.db
      .select({ enabled: staffAccounts.enabled, sessionVersion: staffAccounts.sessionVersion })
      .from(staffAccounts)
      .where(inArray(staffAccounts.id, accountIds));
    expect(stored).toEqual([
      { enabled: false, sessionVersion: 1 },
      { enabled: false, sessionVersion: 1 },
    ]);
    expect(
      await owned!.database.db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.actionKey, 'uat.two_store.account.emergency_retire')),
    ).toHaveLength(2);
  });

  it('rejects retirement under the wrong execution identity', async () => {
    const [eastAccount, southAccount] = provisioned!.accounts;
    await expect(
      retireTwoStoreUat(owned!.database.db, {
        ...input,
        executionId: 'wrong-execution-20261203',
        eastPassword: undefined,
        southPassword: undefined,
        eastAccountId: eastAccount!.id,
        southAccountId: southAccount!.id,
      }),
    ).rejects.toThrow('UAT_PROVISION_AUDIT_MISMATCH:EAST');
  });

  it('emergency retirement survives actor revocation and binding drift but remains ID-bound', async () => {
    const db = owned!.database.db;
    const [eastAccount, southAccount] = provisioned!.accounts;
    const accountIds = [eastAccount!.id, southAccount!.id];
    await db
      .update(staffAccounts)
      .set({ enabled: true })
      .where(inArray(staffAccounts.id, accountIds));
    await db.update(staffAccounts).set({ enabled: false }).where(eq(staffAccounts.id, actorId));
    await db.delete(staffRoles).where(eq(staffRoles.staffAccountId, eastAccount!.id));
    const retirementInput: TwoStoreUatInput = {
      ...input,
      eastPassword: undefined,
      southPassword: undefined,
      eastAccountId: eastAccount!.id,
      southAccountId: southAccount!.id,
    };
    await expect(retireTwoStoreUat(db, retirementInput)).rejects.toThrow('UAT_ACTOR_NOT_ENABLED');
    const retired = await retireTwoStoreUat(db, retirementInput, 'EMERGENCY_RETIRE');
    expect(
      retired.accounts.every((account) => !account.enabled && account.sessionVersion === 2),
    ).toBe(true);
    await expect(
      retireTwoStoreUat(
        db,
        { ...retirementInput, eastAccountId: randomUUID() },
        'EMERGENCY_RETIRE',
      ),
    ).rejects.toThrow('UAT_ACCOUNT_NOT_FOUND:EAST');
  });
});

describe('two-store UAT trusted execution guard', () => {
  const actorId = randomUUID();
  const regionId = randomUUID();
  const eastStoreId = randomUUID();
  const southStoreId = randomUUID();
  const key = Buffer.alloc(32, 42);
  const authorization = {
    schemaVersion: 1,
    approvalRepository: 'Fredilly/Xiaohai',
    approvalIssueNumber: 208,
    approvalOwnerLogin: 'Fredilly',
    approvalCommentId: '7367127301',
    approvalGrantedAtEpochSeconds: approvalGrantedAt,
    executionId: 'guard-test-20261203',
    environment: 'staging',
    databaseName: 'xiaohai_staging',
    tunnelIdentity,
    notBeforeEpochSeconds: notBefore,
    provisionDeadlineEpochSeconds: deadline,
    actorStaffAccountId: actorId,
    eastStore: {
      id: eastStoreId,
      code: 'TEST-UAT-EAST-GUARD',
      name: 'TEST/UAT East Guard',
      regionId,
      franchiseeId: null,
      createdAt: storeCreatedAt,
    },
    southStore: {
      id: southStoreId,
      code: 'TEST-UAT-SOUTH-GUARD',
      name: 'TEST/UAT South Guard',
      regionId,
      franchiseeId: null,
      createdAt: storeCreatedAt,
    },
    eastLoginIdentifier: 'uat.east.guard',
    southLoginIdentifier: 'uat.south.guard',
  } as const;

  function signedEnv(overrides: NodeJS.ProcessEnv = {}) {
    const encoded = Buffer.from(JSON.stringify(authorization), 'utf8').toString('base64url');
    return {
      TWO_STORE_UAT_EXECUTION_ENABLED: 'true',
      APP_ENV: 'staging',
      DATABASE_URL: 'postgresql://user:secret@127.0.0.1:55432/xiaohai_staging',
      TWO_STORE_UAT_TUNNEL_IDENTITY: tunnelIdentity,
      TWO_STORE_UAT_AUTHORIZATION_BASE64URL: encoded,
      TWO_STORE_UAT_AUTHORIZATION_HMAC_SHA256: createHmac('sha256', key)
        .update(encoded)
        .digest('hex'),
      TWO_STORE_UAT_AUTHORIZATION_HMAC_KEY_BASE64: key.toString('base64'),
      TWO_STORE_UAT_EAST_PASSWORD: 'East-Guard-Only-2026',
      TWO_STORE_UAT_SOUTH_PASSWORD: 'South-Guard-Only-2026',
      TWO_STORE_UAT_EAST_ACCOUNT_ID: randomUUID(),
      TWO_STORE_UAT_SOUTH_ACCOUNT_ID: randomUUID(),
      ...overrides,
    } satisfies NodeJS.ProcessEnv;
  }

  it('rejects production, non-loopback, tunnel mismatch and an untrusted authorization', () => {
    expect(() =>
      readTwoStoreUatInput({ ...signedEnv(), APP_ENV: 'production' }, 'PROVISION', referenceNow),
    ).toThrow('TWO_STORE_UAT_STAGING_ONLY');
    expect(() =>
      readTwoStoreUatInput(
        {
          ...signedEnv(),
          DATABASE_URL: 'postgresql://user:secret@staging-db.example.com/xiaohai_staging',
        },
        'PROVISION',
        referenceNow,
      ),
    ).toThrow('TWO_STORE_UAT_DATABASE_MUST_USE_LOOPBACK_TUNNEL');
    expect(() =>
      readTwoStoreUatInput(
        { ...signedEnv(), TWO_STORE_UAT_TUNNEL_IDENTITY: `${tunnelIdentity}wrong` },
        'PROVISION',
        referenceNow,
      ),
    ).toThrow('TWO_STORE_UAT_TUNNEL_IDENTITY_MISMATCH');
    expect(() =>
      readTwoStoreUatInput(
        { ...signedEnv(), TWO_STORE_UAT_AUTHORIZATION_HMAC_SHA256: '0'.repeat(64) },
        'PROVISION',
        referenceNow,
      ),
    ).toThrow('TWO_STORE_UAT_AUTHORIZATION_SIGNATURE_INVALID');
  });

  it('blocks late provision but still permits exact retirement after expiry', () => {
    expect(() => readTwoStoreUatInput(signedEnv(), 'PROVISION', deadline)).toThrow(
      'UAT_WINDOW_EXPIRED',
    );
    const retirement = readTwoStoreUatInput(signedEnv(), 'EMERGENCY_RETIRE', deadline + 3600);
    expect(retirement.executionId).toBe(authorization.executionId);
    expect(retirement.eastAccountId).toMatch(/^[0-9a-f-]{36}$/);
  });
});
