import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { regions, staffAccounts, staffDataScopes, stores } from '@xiaohai/db';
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

  it('refuses missing accounts, requires store scope, grants once and refuses a rerun', async () => {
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
    const [store] = await db
      .insert(stores)
      .values({
        regionId: region!.id,
        code: `MG-S-${suffix}`,
        name: 'Grant test store',
        countryCode: 'CN',
        countryName: 'China',
        city: 'Chengdu',
        timezone: 'Asia/Shanghai',
        addressLine: 'Test only',
        latitude: 30,
        longitude: 104,
      })
      .returning();
    const login = (name: string) => `${name}.${suffix}`;
    const [preview, approve, execute, noScope] = await db
      .insert(staffAccounts)
      .values(
        ['grant.preview', 'grant.approve', 'grant.execute', 'grant.noscope'].map((name) => ({
          loginIdentifier: login(name),
          passwordHash: 'synthetic-test-hash',
          enabled: true,
        })),
      )
      .returning();
    await db.insert(staffDataScopes).values(
      [preview!, approve!, execute!].map((account) => ({
        staffAccountId: account.id,
        scopeType: 'STORE',
        scopeId: store!.id,
      })),
    );
    const systemRows = (
      await db.execute(sql`select system_identifier::text as sysid from pg_control_system()`)
    ).rows as Array<{ sysid: string }>;
    const sysid = systemRows[0]?.sysid ?? '';

    const run = (overrides: Record<string, string> = {}) =>
      spawnSync(process.execPath, ['--conditions=development', '--import', 'tsx/esm', cli], {
        encoding: 'utf8',
        env: {
          ...process.env,
          DATABASE_URL: owned!.url,
          TEST_DATABASE_URL: owned!.url,
          APP_ENV: 'dev',
          NODE_ENV: 'development',
          MEIPING_GRANT_OPERATOR: 'test.operator',
          MEIPING_GRANT_APPROVAL_ID: '123456',
          MEIPING_GRANT_PREVIEW_LOGIN: login('grant.preview'),
          MEIPING_GRANT_APPROVE_LOGIN: login('grant.approve'),
          MEIPING_GRANT_EXECUTE_LOGIN: login('grant.execute'),
          MEIPING_GRANT_EXPECTED_DATABASE: owned!.databaseName,
          MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER: sysid,
          ...overrides,
        },
      });

    const missing = run({ MEIPING_GRANT_APPROVE_LOGIN: login('does.not.exist') });
    expect(missing.status).not.toBe(0);
    expect(missing.stderr).toContain('MEIPING_GRANT_REFUSED');
    expect(
      (
        await db.execute(
          sql`select count(*)::int as count from roles where key like 'MEIPING_IMPORT_%'`,
        )
      ).rows,
    ).toEqual([{ count: 0 }]);

    const noScopeRun = run({ MEIPING_GRANT_EXECUTE_LOGIN: login('grant.noscope') });
    expect(noScopeRun.status).not.toBe(0);
    expect(noScopeRun.stderr).toContain('MEIPING_GRANT_REFUSED');

    const duplicateRun = run({ MEIPING_GRANT_APPROVE_LOGIN: login('grant.preview') });
    expect(duplicateRun.status).not.toBe(0);
    expect(duplicateRun.stderr).toContain('MEIPING_GRANT_REFUSED');

    const success = run();
    expect(success.status, success.stderr).toBe(0);
    expect(success.stdout).toContain('MEIPING_GRANT_OK');
    expect(success.stdout).not.toContain('synthetic-test-hash');
    const state = async () =>
      (
        await db.execute(sql`
          select
            (select count(*)::int from roles where key like 'MEIPING_IMPORT_%') as roles,
            (select count(*)::int from role_permissions rp join roles r on r.id=rp.role_id where r.key like 'MEIPING_IMPORT_%') as role_permissions,
            (select count(*)::int from staff_roles sr join roles r on r.id=sr.role_id where r.key like 'MEIPING_IMPORT_%') as staff_roles,
            (select count(*)::int from audit_logs where action_key='meiping.import.authority.grant') as audits
        `)
      ).rows;
    expect(await state()).toEqual([{ roles: 3, role_permissions: 3, staff_roles: 3, audits: 3 }]);

    const rerun = run();
    expect(rerun.status).not.toBe(0);
    expect(rerun.stderr).toContain('MEIPING_GRANT_REFUSED');
    expect(await state()).toEqual([{ roles: 3, role_permissions: 3, staff_roles: 3, audits: 3 }]);
    expect(noScope).toBeDefined();
  }, 120_000);
});
