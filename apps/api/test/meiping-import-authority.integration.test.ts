import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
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
    const [bootstrap, linjing, fred, wrongStore, alreadyImport, noManage] = await db
      .insert(staffAccounts)
      .values(
        [
          'grant.bootstrap',
          'grant.linjing',
          'grant.fred',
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
      { staffAccountId: bootstrap!.id, scopeType: 'GLOBAL', scopeId: null },
      ...([linjing!, fred!, alreadyImport!] as const).map((account) => ({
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
      { staffAccountId: bootstrap!.id, roleId: operatorRole!.id },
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
          MEIPING_GRANT_OPERATOR_ACCOUNT_ID: bootstrap!.id,
          MEIPING_GRANT_APPROVAL_ID: '123456',
          MEIPING_GRANT_STORE_ID: approvedStore!.id,
          MEIPING_GRANT_IMPORT_OPERATOR_LOGIN: login('grant.linjing'),
          MEIPING_GRANT_APPROVER_LOGIN: login('grant.fred'),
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
            (select count(*)::int from audit_logs where action_key in ('meiping.import.authority.grant','meiping.import.authority.retire') and actor_staff_account_id = ${bootstrap!.id}) as operator_audits
        `)
      ).rows;

    const wrong = run({ MEIPING_GRANT_APPROVER_LOGIN: login('grant.wrongstore') });
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain('MEIPING_GRANT_REFUSED');
    expect(await authorityState()).toEqual([
      { roles: 0, role_permissions: 0, staff_roles: 0, operator_audits: 0 },
    ]);

    const existing = run({ MEIPING_GRANT_APPROVER_LOGIN: login('grant.alreadyimport') });
    expect(existing.status).not.toBe(0);
    expect(existing.stderr).toContain('MEIPING_GRANT_REFUSED');

    const noPerm = run({ MEIPING_GRANT_OPERATOR_ACCOUNT_ID: noManage!.id });
    expect(noPerm.status).not.toBe(0);
    expect(noPerm.stderr).toContain('MEIPING_GRANT_REFUSED');

    const duplicate = run({ MEIPING_GRANT_APPROVER_LOGIN: login('grant.linjing') });
    expect(duplicate.status).not.toBe(0);
    expect(duplicate.stderr).toContain('MEIPING_GRANT_REFUSED');

    await db.insert(staffDataScopes).values({
      staffAccountId: linjing!.id,
      scopeType: 'GLOBAL',
      scopeId: null,
    });
    const extraScope = run();
    expect(extraScope.status).not.toBe(0);
    expect(extraScope.stderr).toContain('MEIPING_GRANT_REFUSED');
    await db
      .delete(staffDataScopes)
      .where(
        and(
          eq(staffDataScopes.staffAccountId, linjing!.id),
          eq(staffDataScopes.scopeType, 'GLOBAL'),
        ),
      );

    const success = run();
    expect(success.status, success.stderr).toBe(0);
    expect(success.stdout).toContain('MEIPING_GRANT_OK');
    expect(success.stdout).not.toContain('synthetic-test-hash');
    expect(await authorityState()).toEqual([
      { roles: 2, role_permissions: 3, staff_roles: 2, operator_audits: 2 },
    ]);

    const rerun = run();
    expect(rerun.status).not.toBe(0);
    expect(rerun.stderr).toContain('MEIPING_GRANT_REFUSED');

    const approverRole = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.key, 'MEIPING_IMPORT_APPROVER'))
      .then((rows) => rows[0]);
    await db.delete(staffRoles).where(eq(staffRoles.roleId, approverRole!.id));
    await db.insert(staffRoles).values({ staffAccountId: linjing!.id, roleId: approverRole!.id });
    const wrongAssignment = run({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(wrongAssignment.status).not.toBe(0);
    expect(wrongAssignment.stderr).toContain('MEIPING_GRANT_REFUSED');
    expect((await authorityState())[0]).toMatchObject({ roles: 2, staff_roles: 2 });
    await db.delete(staffRoles).where(eq(staffRoles.roleId, approverRole!.id));
    await db.insert(staffRoles).values({ staffAccountId: fred!.id, roleId: approverRole!.id });

    await db
      .update(staffAccounts)
      .set({ enabled: false })
      .where(inArray(staffAccounts.id, [linjing!.id, fred!.id]));
    await db
      .insert(staffDataScopes)
      .values({ staffAccountId: linjing!.id, scopeType: 'GLOBAL', scopeId: null });
    const [keepRole] = await db
      .insert(roles)
      .values({ key: `KEEP_ME_${suffix}`, displayName: 'Unrelated role' })
      .returning();
    await db.insert(staffRoles).values({ staffAccountId: linjing!.id, roleId: keepRole!.id });

    const retire = run({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(retire.status, retire.stderr).toBe(0);
    expect(retire.stdout).toContain('MEIPING_RETIRE_OK');
    expect(await authorityState()).toEqual([
      { roles: 0, role_permissions: 0, staff_roles: 0, operator_audits: 4 },
    ]);
    const keepAssignments = await db
      .select({ id: staffRoles.roleId })
      .from(staffRoles)
      .where(eq(staffRoles.roleId, keepRole!.id));
    expect(keepAssignments).toHaveLength(1);

    const secondRetire = run({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(secondRetire.status).not.toBe(0);
    expect(secondRetire.stderr).toContain('MEIPING_GRANT_REFUSED');
  }, 180_000);
});
