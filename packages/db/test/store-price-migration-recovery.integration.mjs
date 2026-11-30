// Rehearse 0042 -> 0043 and restore the pre-0043 snapshot in disposable CI PostgreSQL.
// Never run against a developer, staging, production, or shared database.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';

const input = process.env.TEST_DATABASE_URL ?? '';
let url;
try {
  url = new URL(input);
} catch {
  throw new Error('STORE_PRICE_REHEARSAL_REQUIRES_DISPOSABLE_CI_DATABASE');
}
if (
  process.env.CI !== 'true' ||
  process.env.APP_ENV !== 'dev' ||
  process.env.NODE_ENV !== 'test' ||
  process.env.DATABASE_URL !== input ||
  url.protocol !== 'postgresql:' ||
  url.hostname !== '127.0.0.1' ||
  url.port !== '5432' ||
  url.pathname !== '/xiaohai_test' ||
  url.search !== '' ||
  url.hash !== ''
) {
  throw new Error('STORE_PRICE_REHEARSAL_REQUIRES_DISPOSABLE_CI_DATABASE');
}

const oldName = 'xiaohai_ci_price_0042';
const restoreName = 'xiaohai_ci_price_0042_restore';
const source = fileURLToPath(new URL('../migrations/', import.meta.url));
const folder = mkdtempSync(join(tmpdir(), 'xiaohai-price-0043-'));
const { Pool } = pg;
const controlUrl = new URL(url);
controlUrl.pathname = '/postgres';
const databaseUrl = (name) => {
  const result = new URL(url);
  result.pathname = '/' + name;
  return result.toString();
};
const control = new Pool({ connectionString: controlUrl.toString() });
let upgraded;
let restored;
let createdOld = false;
let createdRestore = false;

function requireState(condition, code) {
  if (!condition) throw new Error(code);
}

function runPgTool(operation, targetUrl) {
  // This GitHub-hosted runner has Docker and a disposable loopback PostgreSQL
  // service. No host volumes, real network endpoints or production credentials.
  const shell =
    operation === 'dump'
      ? 'pg_dump -Fc --no-owner --no-acl --file=/rehearsal/before-0043.dump "$TARGET_DATABASE_URL"'
      : 'pg_restore --exit-on-error --no-owner --no-acl --dbname="$TARGET_DATABASE_URL" /rehearsal/before-0043.dump';
  const result = spawnSync(
    'docker',
    [
      'run',
      '--rm',
      '--network',
      'host',
      '--mount',
      `type=bind,src=${folder},dst=/rehearsal`,
      '--env',
      'TARGET_DATABASE_URL',
      'postgres:17-alpine',
      'sh',
      '-ec',
      shell,
    ],
    {
      env: { ...process.env, TARGET_DATABASE_URL: targetUrl },
      encoding: 'utf8',
      timeout: 90_000,
    },
  );
  requireState(result.status === 0, `DISPOSABLE_PRICE_${operation.toUpperCase()}_FAILED`);
}

async function columnExists(pool) {
  const result = await pool.query(
    `SELECT count(*)::int AS found FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'store_catalog_metadata'
       AND column_name = 'store_price_minor'`,
  );
  return result.rows[0]?.found === 1;
}

async function baseline(pool, storeA, storeB, skuId) {
  const result = await pool.query(
    `SELECT
      (SELECT price_minor FROM skus WHERE id = $1) AS reference_price,
      (SELECT jsonb_agg(jsonb_build_object('store_id', store_id, 'on_hand', on_hand)
         ORDER BY store_id) FROM store_inventory
       WHERE sku_id = $1 AND store_id IN ($2, $3)) AS inventory,
      (SELECT jsonb_agg(jsonb_build_object('store_id', store_id, 'store_note', store_note,
          'version', version) ORDER BY store_id) FROM store_catalog_metadata
       WHERE sku_id = $1 AND store_id IN ($2, $3)) AS metadata`,
    [skuId, storeA, storeB],
  );
  return JSON.stringify(result.rows[0]);
}

try {
  const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8'));
  const i42 = journal.entries.findIndex(
    (entry) => entry.tag === '0042_food_batch_ledger_foundation',
  );
  const i43 = journal.entries.findIndex(
    (entry) => entry.tag === '0043_store_sku_independent_prices',
  );
  requireState(i42 >= 0 && i43 === i42 + 1, 'UNEXPECTED_0042_0043_ORDER');
  mkdirSync(join(folder, 'meta'));
  const through42 = journal.entries.slice(0, i42 + 1);
  const through43 = journal.entries.slice(0, i43 + 1);
  for (const entry of through43) {
    copyFileSync(join(source, entry.tag + '.sql'), join(folder, entry.tag + '.sql'));
  }
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: through42 }),
  );

  await control.query(`CREATE DATABASE "${oldName}"`);
  createdOld = true;
  upgraded = new Pool({ connectionString: databaseUrl(oldName) });
  const db = drizzle(upgraded);
  await migrate(db, { migrationsFolder: folder });
  requireState(!(await columnExists(upgraded)), 'PRE_0043_COLUMN_ALREADY_EXISTS');

  const marker = randomUUID();
  const region = (
    await upgraded.query(
      `INSERT INTO regions (code, name, country_code, country_name)
       VALUES ($1, 'Disposable price region', 'CN', 'China') RETURNING id`,
      [marker],
    )
  ).rows[0];
  const stores = [];
  for (const code of ['A', 'B']) {
    const store = (
      await upgraded.query(
        `INSERT INTO stores
          (code, name, region_id, country_code, country_name, city, timezone,
           address_line, latitude, longitude)
         VALUES ($1, $2, $3, 'CN', 'China', 'Chengdu', 'Asia/Shanghai',
                 'Disposable only', 30, 104) RETURNING id`,
        [marker + code, 'Test ' + code, region.id],
      )
    ).rows[0];
    stores.push(store.id);
  }
  const product = (
    await upgraded.query(
      "INSERT INTO products (name, status) VALUES ('Disposable shared item', 'ACTIVE') RETURNING id",
    )
  ).rows[0];
  const sku = (
    await upgraded.query(
      `INSERT INTO skus (product_id, code, name, price_minor, available_for_sale)
       VALUES ($1, $2, 'Standard', 1000, true) RETURNING id`,
      [product.id, marker],
    )
  ).rows[0];
  for (const storeId of stores) {
    await upgraded.query(
      'INSERT INTO store_inventory (store_id, sku_id, on_hand) VALUES ($1, $2, 7)',
      [storeId, sku.id],
    );
  }
  await upgraded.query(
    "INSERT INTO store_catalog_metadata (store_id, sku_id, store_note) VALUES ($1, $2, 'keep this note')",
    [stores[0], sku.id],
  );
  const original = await baseline(upgraded, stores[0], stores[1], sku.id);
  runPgTool('dump', databaseUrl(oldName));

  // Apply only 0043, not food sale/checkout migrations 0044-0049.
  writeFileSync(
    join(folder, 'meta/_journal.json'),
    JSON.stringify({ ...journal, entries: through43 }),
  );
  await migrate(db, { migrationsFolder: folder });
  requireState(await columnExists(upgraded), '0043_PRICE_COLUMN_MISSING');
  const prices = await upgraded.query(
    `SELECT store_id, store_price_minor, store_note FROM store_catalog_metadata
     WHERE sku_id = $1 ORDER BY store_id`,
    [sku.id],
  );
  requireState(
    prices.rows.length === 2 &&
      prices.rows.every((row) => row.store_price_minor === 1000) &&
      prices.rows.some((row) => row.store_note === 'keep this note'),
    '0043_PRICE_BACKFILL_OR_EXISTING_METADATA_CHANGED',
  );
  await upgraded.query(
    'UPDATE store_catalog_metadata SET store_price_minor = 1250 WHERE store_id = $1 AND sku_id = $2',
    [stores[0], sku.id],
  );
  await upgraded.query(
    'UPDATE store_catalog_metadata SET store_price_minor = 1500 WHERE store_id = $1 AND sku_id = $2',
    [stores[1], sku.id],
  );
  const separation = await upgraded.query(
    `SELECT
       (SELECT price_minor FROM skus WHERE id = $1) AS reference_price,
       (SELECT store_price_minor FROM store_catalog_metadata
        WHERE store_id = $2 AND sku_id = $1) AS price_a,
       (SELECT store_price_minor FROM store_catalog_metadata
        WHERE store_id = $3 AND sku_id = $1) AS price_b`,
    [sku.id, stores[0], stores[1]],
  );
  requireState(
    separation.rows[0]?.reference_price === 1000 &&
      separation.rows[0]?.price_a === 1250 &&
      separation.rows[0]?.price_b === 1500,
    '0043_STORE_PRICE_ISOLATION_FAILED',
  );
  let negativePriceCode;
  try {
    await upgraded.query(
      'UPDATE store_catalog_metadata SET store_price_minor = -1 WHERE store_id = $1 AND sku_id = $2',
      [stores[0], sku.id],
    );
  } catch (error) {
    negativePriceCode = error.code;
  }
  requireState(negativePriceCode === '23514', '0043_NEGATIVE_PRICE_WAS_NOT_REJECTED');

  // Restore the exact pre-0043 backup into a SECOND disposable database.
  await control.query(`CREATE DATABASE "${restoreName}"`);
  createdRestore = true;
  runPgTool('restore', databaseUrl(restoreName));
  restored = new Pool({ connectionString: databaseUrl(restoreName) });
  requireState(!(await columnExists(restored)), '0043_ROLLBACK_RESTORED_NEW_COLUMN');
  requireState(
    (await baseline(restored, stores[0], stores[1], sku.id)) === original,
    '0043_ROLLBACK_RESTORED_DATA_MISMATCH',
  );
  const noTrigger = await restored.query(
    "SELECT count(*)::int AS count FROM pg_trigger WHERE tgname = 'store_inventory_initialize_price'",
  );
  requireState(noTrigger.rows[0]?.count === 0, '0043_ROLLBACK_LEFT_TRIGGER');
  console.log(
    'PASS: isolated PostgreSQL 0042 -> 0043 store pricing, multi-store isolation, constraint, pre-0043 snapshot restore.',
  );
} finally {
  await restored?.end();
  await upgraded?.end();
  if (createdRestore) await control.query(`DROP DATABASE "${restoreName}" WITH (FORCE)`);
  if (createdOld) await control.query(`DROP DATABASE "${oldName}" WITH (FORCE)`);
  await control.end();
  rmSync(folder, { recursive: true, force: true });
}
