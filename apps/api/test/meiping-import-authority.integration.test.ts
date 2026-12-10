import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { inArray, sql } from 'drizzle-orm';
import {
  permissions,
  regions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
  stores,
} from '@xiaohai/db';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const suite = owned ? describe : describe.skip;
const cli = fileURLToPath(new URL('../provision-meiping-import-authority.mjs', import.meta.url));

suite('Meiping import authority provisioning', () => {
  beforeAll(async () => {
    await owned!.start();
  }, 60_000);
  afterAll(async () => {
    await owned?.stop();
  });

  it('enforces exact scope, existing permissions, operator identity, grant and retirement', async () => {
    const db = owned!.database.db;
    const suffix = randomUUID().slice(0, 8);
    const [region] = await db
      .insert(regions)
      .values({
        code: `MG-R-${suffix}`,
        name: 'Grant test region',
        countryCode: 'CN',
        countryName: 'China',
      })
      .returning();
    const [approvedStore, otherStore] = await db
      .insert(stores)
      .values(
        ['APPROVED', 'OTHER'].map((label) => ({
          regionId: region!.id,
          code: `MG-${label}-${suffix}`,
          name: `Grant ${label} store`,
          countryCode: 'CN',
          countryName: 'China',
          city: 'Chengdu',
          timezone: 'Asia/Shanghai',
          addressLine: 'Test only',
          latitude: 30,
          longitude: 104,
        })),
      )
      .returning();
    const login = (name: string) => `${name}.${suffix}`;
    const [operator, preview, approve, execute, wrongStore, alreadyImport, noManage] = await db
      .insert(staffAccounts)
      .values(
        [
          'grant.operator',
          'grant.preview',
          'grant.approve',
          'grant.execute',
          'grant.wrongstore',
          'grant.alreadyimport',
          'grant.nomanage',
        ].map((name) => ({
          loginIdentifier: login(name),
          passwordHash: 'synthetic-test-hash',
          enabled: true,
        })),
      )
      .returning();
    await db.insert(staffDataScopes).values([
      { staffAccountId: operator!.id, scopeType: 'GLOBAL', scopeId: null },
      ...([preview!, approve!, execute!, alreadyImport!] as const).map((account) => ({
        staffAccountId: account.id,
        scopeType: 'STORE',
        scopeId: approvedStore!.id,
      })),
      { staffAccountId: wrongStore!.id, scopeType: 'STORE', scopeId: otherStore!.id },
      { staffAccountId: noManage!.id, scopeType: 'STORE', scopeId: approvedStore!.id },
    ]);
    await db
      .insert(permissions)
      .values([
        { key: 'staff.manage', displayName: 'Manage staff' },
        { key: 'meiping.import.preview', displayName: 'Preview import' },
      ])
      .onConflictDoNothing();
    const permissionRows = await db
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions)
      .where(inArray(permissions.key, ['staff.manage', 'meiping.import.preview']));
    const staffManage = permissionRows.find((row) => row.key === 'staff.manage');
    const importPermission = permissionRows.find((row) => row.key === 'meiping.import.preview');
    const [operatorRole] = await db
      .insert(roles)
      .values({ key: `GRANT_OPERATOR_${suffix}`, displayName: 'Grant operator' })
      .returning();
    const [importRole] = await db
      .insert(roles)
      .values({ key: `EXISTING_IMPORT_${suffix}`, displayName: 'Existing import' })
      .returning();
    await db.insert(rolePermissions).values([
      { roleId: operatorRole!.id, permissionId: staffManage!.id },
      { roleId: importRole!.id, permissionId: importPermission!.id },
    ]);
    await db.insert(staffRoles).values([
      { staffAccountId: operator!.id, roleId: operatorRole!.id },
      { staffAccountId: alreadyImport!.id, roleId: importRole!.id },
    ]);
    const systemRows = (
      await db.execute(sql`select system_identifier::text as sysid from pg_control_system()`)
    ).rows as Array<{ sysid: string }>;

    const run = (overrides: Record<string, string> = {}) =>
      spawnSync(process.execPath, ['--conditions=development', '--import', 'tsx/esm', cli], {
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: owned!.url,
          TEST_DATABASE_URL: owned!.url,
          APP_ENV: 'dev',
          NODE_ENV: 'development',
          MEIPING_GRANT_MODE: 'GRANT',
          MEIPING_GRANT_OPERATOR: 'test.operator',
          MEIPING_GRANT_OPERATOR_ACCOUNT_ID: operator!.id,
          MEIPING_GRANT_APPROVAL_ID: '123456',
          MEIPING_GRANT_STORE_ID: approvedStore!.id,
          MEIPING_GRANT_PREVIEW_LOGIN: login('grant.preview'),
          MEIPING_GRANT_APPROVE_LOGIN: login('grant.approve'),
          MEIPING_GRANT_EXECUTE_LOGIN: login('grant.execute'),
          MEIPING_GRANT_EXPECTED_DATABASE: owned!.databaseName,
          MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER: systemRows[0]?.sysid ?? '',
          ...overrides,
        },
      });
    const authorityState = async () =>
      (
        await db.execute(sql`
          select
            (select count(*)::int from roles where key like 'MEIPING_IMPORT_%') as roles,
            (select count(*)::int from role_permissions rp join roles r on r.id=rp.role_id where r.key like 'MEIPING_IMPORT_%') as role_permissions,
            (select count(*)::int from staff_roles sr join roles r on r.id=sr.role_id where r.key like 'MEIPING_IMPORT_%') as staff_roles,
            (select count(*)::int from audit_logs where action_key in ('meiping.import.authority.grant','meiping.import.authority.retire') and actor_staff_account_id = ${operator!.id}) as operator_audits
        `)
      ).rows;

    const wrong = run({ MEIPING_GRANT_EXECUTE_LOGIN: login('grant.wrongstore') });
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain('MEIPING_GRANT_REFUSED');
    expect(await authorityState()).toEqual([
      { roles: 0, role_permissions: 0, staff_roles: 0, operator_audits: 0 },
    ]);

    const existing = run({ MEIPING_GRANT_EXECUTE_LOGIN: login('grant.alreadyimport') });
    expect(existing.status).not.toBe(0);
    expect(existing.stderr).toContain('MEIPING_GRANT_REFUSED');

    const noPerm = run({ MEIPING_GRANT_OPERATOR_ACCOUNT_ID: noManage!.id });
    expect(noPerm.status).not.toBe(0);
    expect(noPerm.stderr).toContain('MEIPING_GRANT_REFUSED');

    const success = run();
    expect(success.status, success.stderr).toBe(0);
    expect(success.stdout).toContain('MEIPING_GRANT_OK');
    expect(success.stdout).not.toContain('synthetic-test-hash');
    expect(await authorityState()).toEqual([
      { roles: 3, role_permissions: 3, staff_roles: 3, operator_audits: 3 },
    ]);

    const rerun = run();
    expect(rerun.status).not.toBe(0);
    expect(rerun.stderr).toContain('MEIPING_GRANT_REFUSED');

    const retire = run({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(retire.status, retire.stderr).toBe(0);
    expect(retire.stdout).toContain('MEIPING_RETIRE_OK');
    expect(await authorityState()).toEqual([
      { roles: 0, role_permissions: 0, staff_roles: 0, operator_audits: 6 },
    ]);

    const secondRetire = run({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(secondRetire.status).not.toBe(0);
    expect(secondRetire.stderr).toContain('MEIPING_GRANT_REFUSED');
  }, 180_000);
});
