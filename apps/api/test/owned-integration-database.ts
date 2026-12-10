import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { createDatabase } from '@xiaohai/db';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';

/** An independently migrated synthetic database, never a reused test/merchant DB.
 * Required for COMMIT/parallel-connection tests of immutable ledgers: cleanup may
 * not weaken triggers or leave records for legacy broad-delete fixtures.
 */
export function createOwnedIntegrationDatabase(env: NodeJS.ProcessEnv) {
  if (!assertMeipingApplyDisposableDatabase(env)) return null;
  const name = `xiaohai_i208_test_${randomUUID().replaceAll('-', '')}`;
  // The parent guard checks the exact effective allowlisted local DB BEFORE any
  // connection. The child DB has a fresh random name and cannot match that
  // fixed-name allowlist; only its pathname may differ from the vetted parent.
  const parent = new URL(env.TEST_DATABASE_URL ?? env.DATABASE_URL!);
  const target = new URL(parent.href);
  target.pathname = `/${name}`;
  if (
    !/^xiaohai_i208_test_[a-f0-9]{32}$/.test(target.pathname.slice(1)) ||
    target.origin !== parent.origin ||
    target.username !== parent.username ||
    target.password !== parent.password ||
    target.search !== parent.search ||
    target.hash !== parent.hash
  ) {
    throw new Error('Owned integration database must derive from an allowlisted local test DB');
  }
  const childEnv = { ...env, DATABASE_URL: target.href, TEST_DATABASE_URL: target.href };
  const admin = createDatabase(env);
  const database = createDatabase(childEnv);
  let created = false;
  return {
    database,
    url: target.href,
    databaseName: name,
    async start() {
      await admin.pool.query(`CREATE DATABASE "${name}"`);
      created = true;
      await migrate(database.db, {
        migrationsFolder: fileURLToPath(
          new URL('../../../packages/db/migrations', import.meta.url),
        ),
      });
    },
    async stop() {
      await database.pool.end();
      try {
        if (created) await admin.pool.query(`DROP DATABASE "${name}"`);
      } finally {
        await admin.pool.end();
      }
    },
  };
}
