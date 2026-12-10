import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  permissions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
} from '@xiaohai/db';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const suite = owned ? describe : describe.skip;
const cli = fileURLToPath(new URL('../provision-cms-home-permission.mjs', import.meta.url));
const cliSha256 = createHash('sha256').update(readFileSync(cli)).digest('hex');

suite('bounded CMS HOME permission authority', () => {
  beforeAll(async () => owned!.start(), 60_000);
  afterAll(async () => owned?.stop());

  it('rejects self/expired/wrong-scope grants and safely grants then retires only one role', async () => {
    const db = owned!.database.db;
    const suffix = randomUUID().slice(0, 8);
    const [operator, target, other] = await db
      .insert(staffAccounts)
      .values(
        ['operator', 'target', 'other'].map((name) => ({
          loginIdentifier: `cms.${name}.${suffix}`,
          passwordHash: 'synthetic-test-hash',
          enabled: true,
        })),
      )
      .returning();
    await db.insert(staffDataScopes).values([
      { staffAccountId: operator!.id, scopeType: 'GLOBAL', scopeId: null },
      { staffAccountId: target!.id, scopeType: 'GLOBAL', scopeId: null },
      { staffAccountId: other!.id, scopeType: 'GLOBAL', scopeId: null },
    ]);
    await db
      .insert(permissions)
      .values([
        { key: 'staff.manage', displayName: 'Manage staff' },
        { key: 'cms.home.manage', displayName: 'Manage home CMS' },
      ])
      .onConflictDoNothing();
    const permissionRows = await db
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions)
      .where(inArray(permissions.key, ['staff.manage', 'cms.home.manage']));
    const [operatorRole, unrelatedRole] = await db
      .insert(roles)
      .values([
        { key: `CMS_OPERATOR_${suffix}`, displayName: 'CMS operator' },
        { key: `CMS_UNRELATED_${suffix}`, displayName: 'Unrelated role' },
      ])
      .returning();
    await db.insert(rolePermissions).values({
      roleId: operatorRole!.id,
      permissionId: permissionRows.find((row) => row.key === 'staff.manage')!.id,
    });
    await db.insert(staffRoles).values([
      { staffAccountId: operator!.id, roleId: operatorRole!.id },
      { staffAccountId: target!.id, roleId: unrelatedRole!.id },
    ]);
    const systemRows = (
      await db.execute(sql`select system_identifier::text as sysid from pg_control_system()`)
    ).rows as Array<{ sysid: string }>;
    const systemIdentifier = systemRows[0]?.sysid;
    if (!systemIdentifier) throw new Error('test PostgreSQL system identifier missing');
    const baseEnv = {
      ...process.env,
      DATABASE_URL: owned!.url,
      TEST_DATABASE_URL: owned!.url,
      APP_ENV: 'dev',
      NODE_ENV: 'development',
      CMS_HOME_GRANT_MODE: 'GRANT',
      CMS_HOME_GRANT_OPERATOR: 'test.operator',
      CMS_HOME_GRANT_OPERATOR_ACCOUNT_ID: operator!.id,
      CMS_HOME_GRANT_TARGET_ACCOUNT_ID: target!.id,
      CMS_HOME_GRANT_TARGET_LOGIN: target!.loginIdentifier,
      CMS_HOME_GRANT_APPROVAL_ID: '7654321',
      CMS_HOME_GRANT_APPROVAL_EXPIRES_EPOCH: String(Math.floor(Date.now() / 1000) + 3600),
      CMS_HOME_GRANT_EXPECTED_DATABASE: owned!.databaseName,
      CMS_HOME_GRANT_EXPECTED_SYSTEM_IDENTIFIER: systemIdentifier,
      CMS_HOME_GRANT_APPROVED_SCRIPT_SHA256: cliSha256,
    };
    const run = (overrides: Record<string, string> = {}) =>
      spawnSync(process.execPath, ['--conditions=development', '--import', 'tsx/esm', cli], {
        encoding: 'utf8',
        env: { ...baseEnv, ...overrides },
      });
    const state = async () =>
      (
        await db.execute(sql`
          select
            (select count(*)::int from roles where key = 'CMS_HOME_EDITOR_ONESHOT') as roles,
            (select count(*)::int from role_permissions rp join roles r on r.id=rp.role_id where r.key = 'CMS_HOME_EDITOR_ONESHOT') as role_permissions,
            (select count(*)::int from staff_roles sr join roles r on r.id=sr.role_id where r.key = 'CMS_HOME_EDITOR_ONESHOT') as staff_roles,
            (select count(*)::int from audit_logs where action_key in ('cms.home.authority.grant','cms.home.authority.retire') and actor_staff_account_id = ${operator!.id}) as audits
        `)
      ).rows;

    const self = run({
      CMS_HOME_GRANT_TARGET_ACCOUNT_ID: operator!.id,
      CMS_HOME_GRANT_TARGET_LOGIN: operator!.loginIdentifier,
    });
    expect(self.status).not.toBe(0);
    expect(self.stderr).toContain('self-grant is forbidden');
    const expired = run({
      CMS_HOME_GRANT_APPROVAL_EXPIRES_EPOCH: String(Math.floor(Date.now() / 1000) - 1),
    });
    expect(expired.status).not.toBe(0);
    expect(expired.stderr).toContain('approval expired');
    const wrongScript = run({ CMS_HOME_GRANT_APPROVED_SCRIPT_SHA256: '0'.repeat(64) });
    expect(wrongScript.status).not.toBe(0);
    expect(wrongScript.stderr).toContain('script identity mismatch');
    expect(await state()).toEqual([{ roles: 0, role_permissions: 0, staff_roles: 0, audits: 0 }]);

    await db.insert(staffDataScopes).values({
      staffAccountId: target!.id,
      scopeType: 'STORE',
      scopeId: randomUUID(),
    });
    const extraScope = run();
    expect(extraScope.status).not.toBe(0);
    expect(extraScope.stderr).toContain('exactly one GLOBAL scope');
    await db
      .delete(staffDataScopes)
      .where(
        and(eq(staffDataScopes.staffAccountId, target!.id), eq(staffDataScopes.scopeType, 'STORE')),
      );

    const granted = run();
    expect(granted.status, granted.stderr).toBe(0);
    expect(granted.stdout).toContain('CMS_HOME_GRANT_OK');
    expect(granted.stdout).not.toContain('synthetic-test-hash');
    expect(await state()).toEqual([{ roles: 1, role_permissions: 1, staff_roles: 1, audits: 1 }]);
    const rerun = run();
    expect(rerun.status).not.toBe(0);

    const boundedRole = await db
      .select({ id: roles.id })
      .from(roles)
      .where(eq(roles.key, 'CMS_HOME_EDITOR_ONESHOT'))
      .then((rows) => rows[0]!);
    await db.delete(staffRoles).where(eq(staffRoles.roleId, boundedRole.id));
    await db.insert(staffRoles).values({ staffAccountId: other!.id, roleId: boundedRole.id });
    const wrongRetire = run({ CMS_HOME_GRANT_MODE: 'RETIRE' });
    expect(wrongRetire.status).not.toBe(0);
    expect(wrongRetire.stderr).toContain('approved target');
    expect((await state())[0]).toMatchObject({ roles: 1, staff_roles: 1, audits: 1 });
    await db.delete(staffRoles).where(eq(staffRoles.roleId, boundedRole.id));
    await db.insert(staffRoles).values({ staffAccountId: target!.id, roleId: boundedRole.id });

    await db.update(staffAccounts).set({ enabled: false }).where(eq(staffAccounts.id, target!.id));
    await db.insert(staffDataScopes).values({
      staffAccountId: target!.id,
      scopeType: 'STORE',
      scopeId: randomUUID(),
    });
    const retired = run({
      CMS_HOME_GRANT_MODE: 'RETIRE',
      CMS_HOME_GRANT_APPROVAL_EXPIRES_EPOCH: String(Math.floor(Date.now() / 1000) - 1),
    });
    expect(retired.status, retired.stderr).toBe(0);
    expect(retired.stdout).toContain('CMS_HOME_RETIRE_OK');
    expect(await state()).toEqual([{ roles: 0, role_permissions: 0, staff_roles: 0, audits: 2 }]);
    const [targetAfter] = await db
      .select({ sessionVersion: staffAccounts.sessionVersion })
      .from(staffAccounts)
      .where(eq(staffAccounts.id, target!.id));
    expect(targetAfter!.sessionVersion).toBe(1);
    const unrelatedAssignment = await db
      .select({ roleId: staffRoles.roleId })
      .from(staffRoles)
      .where(eq(staffRoles.roleId, unrelatedRole!.id));
    expect(unrelatedAssignment).toHaveLength(1);

    const replay = run();
    expect(replay.status).not.toBe(0);
    expect(replay.stderr).toContain('approval already consumed');
    expect(await state()).toEqual([{ roles: 0, role_permissions: 0, staff_roles: 0, audits: 2 }]);
  }, 180_000);
});
