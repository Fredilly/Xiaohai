import { randomUUID } from 'node:crypto';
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
  storeStaff,
  stores,
} from '@xiaohai/db';
import {
  provisionTwoStoreUat,
  readTwoStoreUatInput,
  retireTwoStoreUat,
  TWO_STORE_UAT_PERMISSION_KEYS,
  TWO_STORE_UAT_ROLE_KEY,
  type TwoStoreUatInput,
} from '../src/operations/two-store-uat-bootstrap.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';

const owned = createOwnedIntegrationDatabase(process.env);
const suite = owned ? describe : describe.skip;

suite('two-store UAT one-shot bootstrap', () => {
  const actorId = randomUUID();
  const eastStoreId = randomUUID();
  const southStoreId = randomUUID();
  const input: TwoStoreUatInput = {
    approvalCommentId: '7367127301',
    executionId: 'isolated-test-20261203',
    actorStaffAccountId: actorId,
    eastStoreId,
    southStoreId,
    eastLoginIdentifier: 'uat.east.20261203',
    southLoginIdentifier: 'uat.south.20261203',
    eastPassword: 'East-Isolated-Only-2026',
    southPassword: 'South-Isolated-Only-2026',
  };

  beforeAll(async () => {
    await owned!.start();
    const db = owned!.database.db;
    const [region] = await db
      .insert(regions)
      .values({
        code: 'UAT-R',
        name: 'UAT Region',
        countryCode: 'CN',
        countryName: 'China',
      })
      .returning({ id: regions.id });
    await db.insert(stores).values([
      {
        id: eastStoreId,
        code: 'UAT-EAST',
        regionId: region!.id,
        name: 'UAT East',
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Synthetic East',
        latitude: 30,
        longitude: 104,
      },
      {
        id: southStoreId,
        code: 'UAT-SOUTH',
        regionId: region!.id,
        name: 'UAT South',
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
    await expect(provisionTwoStoreUat(owned!.database.db, input)).rejects.toThrow(
      'UAT_ACTOR_GLOBAL_REQUIRED',
    );
    expect(
      await owned!.database.db.select().from(roles).where(eq(roles.key, TWO_STORE_UAT_ROLE_KEY)),
    ).toHaveLength(0);
    expect(
      await owned!.database.db
        .select()
        .from(staffAccounts)
        .where(
          inArray(staffAccounts.loginIdentifier, [
            input.eastLoginIdentifier,
            input.southLoginIdentifier,
          ]),
        ),
    ).toHaveLength(0);
  });

  it('provisions two STORE-only identities atomically, rejects replay, then disables and revokes sessions', async () => {
    const db = owned!.database.db;
    await db.insert(staffDataScopes).values({
      staffAccountId: actorId,
      scopeType: 'GLOBAL',
      scopeId: null,
    });

    const provisioned = await provisionTwoStoreUat(db, input);
    expect(provisioned.action).toBe('PROVISION');
    expect(provisioned.accounts).toHaveLength(2);
    expect(provisioned.permissionKeys).toEqual(TWO_STORE_UAT_PERMISSION_KEYS);
    expect(provisioned.accounts.every((account) => account.enabled)).toBe(true);

    const accountIds = provisioned.accounts.map((account) => account.id);
    const scopes = await db
      .select({
        staffAccountId: staffDataScopes.staffAccountId,
        type: staffDataScopes.scopeType,
        id: staffDataScopes.scopeId,
      })
      .from(staffDataScopes)
      .where(inArray(staffDataScopes.staffAccountId, accountIds));
    expect(scopes).toHaveLength(2);
    expect(scopes.every((scope) => scope.type === 'STORE')).toBe(true);
    expect(scopes.some((scope) => scope.type === 'GLOBAL')).toBe(false);
    expect(
      await db.select().from(storeStaff).where(inArray(storeStaff.staffAccountId, accountIds)),
    ).toHaveLength(2);
    expect(
      await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.actionKey, 'uat.two_store.account.provision')),
    ).toHaveLength(2);

    await expect(provisionTwoStoreUat(db, input)).rejects.toThrow('UAT_ROLE_ALREADY_EXISTS');
    expect(
      await db
        .select()
        .from(staffAccounts)
        .where(
          inArray(staffAccounts.loginIdentifier, [
            input.eastLoginIdentifier,
            input.southLoginIdentifier,
          ]),
        ),
    ).toHaveLength(2);

    const retired = await retireTwoStoreUat(db, {
      ...input,
      eastPassword: undefined,
      southPassword: undefined,
    });
    expect(retired.action).toBe('RETIRE');
    expect(
      retired.accounts.every((account) => !account.enabled && account.sessionVersion === 1),
    ).toBe(true);
    const stored = await db
      .select({ enabled: staffAccounts.enabled, sessionVersion: staffAccounts.sessionVersion })
      .from(staffAccounts)
      .where(inArray(staffAccounts.id, accountIds));
    expect(stored).toEqual([
      { enabled: false, sessionVersion: 1 },
      { enabled: false, sessionVersion: 1 },
    ]);
    expect(
      await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.actionKey, 'uat.two_store.account.retire')),
    ).toHaveLength(2);

    const retiredAgain = await retireTwoStoreUat(db, {
      ...input,
      eastPassword: undefined,
      southPassword: undefined,
    });
    expect(retiredAgain.accounts.every((account) => account.sessionVersion === 1)).toBe(true);
  });
});

describe('two-store UAT execution guard', () => {
  it('rejects production and non-loopback databases before opening a pool', () => {
    const base = {
      TWO_STORE_UAT_EXECUTION_ENABLED: 'true',
      APP_ENV: 'staging',
      DATABASE_URL: 'postgresql://user:secret@127.0.0.1:55432/xiaohai_staging',
      TWO_STORE_UAT_EXPECTED_DATABASE: 'xiaohai_staging',
      TWO_STORE_UAT_APPROVAL_COMMENT_ID: '7367127301',
      TWO_STORE_UAT_EXECUTION_ID: 'guard-test-20261203',
      TWO_STORE_UAT_ACTOR_STAFF_ID: randomUUID(),
      TWO_STORE_UAT_EAST_STORE_ID: randomUUID(),
      TWO_STORE_UAT_SOUTH_STORE_ID: randomUUID(),
      TWO_STORE_UAT_EAST_LOGIN: 'uat.east.guard',
      TWO_STORE_UAT_SOUTH_LOGIN: 'uat.south.guard',
      TWO_STORE_UAT_EAST_PASSWORD: 'East-Guard-Only-2026',
      TWO_STORE_UAT_SOUTH_PASSWORD: 'South-Guard-Only-2026',
    } satisfies NodeJS.ProcessEnv;
    expect(() => readTwoStoreUatInput({ ...base, APP_ENV: 'production' }, 'PROVISION')).toThrow(
      'TWO_STORE_UAT_STAGING_ONLY',
    );
    expect(() =>
      readTwoStoreUatInput(
        {
          ...base,
          DATABASE_URL: 'postgresql://user:secret@staging-db.example.com/xiaohai_staging',
        },
        'PROVISION',
      ),
    ).toThrow('TWO_STORE_UAT_DATABASE_MUST_USE_LOOPBACK_TUNNEL');
  });
});
