import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assertMeipingApplyDisposableDatabase } from './meiping-apply-database-guard.js';
import { createOwnedIntegrationDatabase } from './owned-integration-database.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, inArray, sql } from 'drizzle-orm';
import {
  auditLogs,
  meipingImportBatches,
  meipingImportResults,
  meipingReviewDecisions,
  meipingReviewSessions,
  permissions,
  regions,
  rolePermissions,
  roles,
  staffAccounts,
  staffDataScopes,
  staffRoles,
  stores,
} from '@xiaohai/db';
import { buildApp } from '../src/app.js';
import {
  DrizzleStaffAuthorizationRepository,
  StaffAuthorizationService,
} from '../src/auth/staff-authorization.js';
import { ScryptPasswordHasher } from '../src/auth/password.js';
import { StaffAuthService } from '../src/auth/staff-auth-service.js';
import { DrizzleStaffAccountRepository } from '../src/auth/staff-repository.js';
import { StaffSessionService } from '../src/auth/staff-session.js';
import { registerMeipingApplyRoutes } from '../src/migration/meiping-apply-routes.js';
import { registerInventoryOperationsRoutes } from '../src/inventory/inventory-operations-routes.js';
import { InventoryOperationsService } from '../src/inventory/inventory-operations-service.js';
import { MeipingApplyService } from '../src/migration/meiping-apply-service.js';
import { StoreNetworkService } from '../src/stores/store-service.js';
import type { MeipingPreflightReport } from '../src/migration/meiping-preflight.js';

const enabled = assertMeipingApplyDisposableDatabase(process.env);
const owned = enabled ? createOwnedIntegrationDatabase(process.env) : null;
const database = owned?.database ?? null;
const suite = database ? describe : describe.skip;
const sessionSecret = 'meiping-http-integration-secret-at-least-32-bytes';

suite('Meiping guarded apply HTTP Staff Auth and scope integration', () => {
  beforeAll(async () => {
    await owned!.start();
  }, 60_000);

  const created = {
    region: '',
    stores: [] as string[],
    staff: [] as string[],
    role: '',
    permissionIds: [] as string[],
    session: '',
    batch: '',
  };

  afterAll(async () => {
    if (!database) return;
    if (created.batch) {
      await database.db
        .delete(meipingImportResults)
        .where(eq(meipingImportResults.batchId, created.batch));
      await database.db
        .delete(meipingImportBatches)
        .where(eq(meipingImportBatches.id, created.batch));
    }
    if (created.session) {
      await database.db
        .delete(meipingReviewDecisions)
        .where(eq(meipingReviewDecisions.sessionId, created.session));
      await database.db
        .delete(meipingReviewSessions)
        .where(eq(meipingReviewSessions.id, created.session));
    }
    if (created.staff.length) {
      await database.db
        .delete(auditLogs)
        .where(inArray(auditLogs.actorStaffAccountId, created.staff));
      await database.db
        .delete(staffDataScopes)
        .where(inArray(staffDataScopes.staffAccountId, created.staff));
      await database.db.delete(staffRoles).where(inArray(staffRoles.staffAccountId, created.staff));
      await database.db.delete(staffAccounts).where(inArray(staffAccounts.id, created.staff));
    }
    if (created.role)
      await database.db.delete(rolePermissions).where(eq(rolePermissions.roleId, created.role));
    if (created.permissionIds.length)
      await database.db.delete(permissions).where(inArray(permissions.id, created.permissionIds));
    if (created.role) await database.db.delete(roles).where(eq(roles.id, created.role));
    if (created.stores.length)
      await database.db.delete(stores).where(inArray(stores.id, created.stores));
    if (created.region) await database.db.delete(regions).where(eq(regions.id, created.region));
    await owned?.stop();
  });

  it('authenticates real Staff sessions and rejects cross-store read/approve/execute', async () => {
    const suffix = randomUUID().slice(0, 8);
    const password = `local-only-${randomUUID()}`;
    const [region] = await database!.db
      .insert(regions)
      .values({
        code: `HTTP-R-${suffix}`,
        name: 'HTTP security region',
        countryCode: 'CN',
        countryName: 'China',
      })
      .returning({ id: regions.id });
    created.region = region!.id;
    const createdStores = await database!.db
      .insert(stores)
      .values([
        {
          regionId: region!.id,
          code: `HTTP-A-${suffix}`,
          name: 'HTTP security store A',
          countryCode: 'CN',
          countryName: 'China',
          city: 'Chengdu',
          timezone: 'Asia/Shanghai',
          addressLine: 'Disposable HTTP test',
          latitude: 30.5,
          longitude: 104,
        },
        {
          regionId: region!.id,
          code: `HTTP-B-${suffix}`,
          name: 'HTTP security store B',
          countryCode: 'CN',
          countryName: 'China',
          city: 'Chengdu',
          timezone: 'Asia/Shanghai',
          addressLine: 'Disposable HTTP test',
          latitude: 30.51,
          longitude: 104.01,
        },
      ])
      .returning({ id: stores.id });
    const firstStore = createdStores[0];
    const secondStore = createdStores[1];
    if (!firstStore?.id || !secondStore?.id) throw new Error('HTTP test stores were not created');
    created.stores = createdStores.map((store) => store.id);
    const storeAId: string = firstStore.id;
    const storeBId: string = secondStore.id;
    const basePermissionKeys = [
      'stores.read',
      'staff.manage',
      'meiping.import.preview',
      'meiping.import.approve',
      'meiping.import.execute',
    ];
    for (const key of basePermissionKeys) {
      const [existing] = await database!.db
        .select({ id: permissions.id })
        .from(permissions)
        .where(eq(permissions.key, key));
      if (!existing) {
        const [createdPermission] = await database!.db
          .insert(permissions)
          .values({ key, displayName: key })
          .returning({ id: permissions.id });
        created.permissionIds.push(createdPermission!.id);
      }
    }
    const baseRows = await database!.db
      .select({ id: permissions.id, key: permissions.key })
      .from(permissions)
      .where(inArray(permissions.key, basePermissionKeys));
    const basePerm = new Map(baseRows.map((row) => [row.key, row.id]));
    const [storeReadRole] = await database!.db
      .insert(roles)
      .values({ key: `HTTP-STORE-READ-${suffix}`, displayName: 'HTTP store read' })
      .returning({ id: roles.id });
    created.role = storeReadRole!.id;
    await database!.db.insert(rolePermissions).values({
      roleId: storeReadRole!.id,
      permissionId: basePerm.get('stores.read')!,
    });
    const passwordHash = await new ScryptPasswordHasher().hash(password);
    const accounts = await database!.db
      .insert(staffAccounts)
      .values([
        { loginIdentifier: `http-a-${suffix}`, passwordHash },
        { loginIdentifier: `http-b-${suffix}`, passwordHash },
        { loginIdentifier: `http-reviewer-${suffix}`, passwordHash },
        { loginIdentifier: `http-operator-${suffix}`, passwordHash },
      ])
      .returning({ id: staffAccounts.id, loginIdentifier: staffAccounts.loginIdentifier });
    if (accounts.length !== 4) throw new Error('HTTP test staff accounts were not created');
    const actorId: string = accounts[0]!.id;
    const storeStaffId: string = accounts[1]!.id;
    const reviewerId: string = accounts[2]!.id;
    const operatorId: string = accounts[3]!.id;
    created.staff = accounts.map((account) => account.id);
    const [operatorRole] = await database!.db
      .insert(roles)
      .values({ key: `HTTP-OPERATOR-${suffix}`, displayName: 'HTTP operator' })
      .returning({ id: roles.id });
    await database!.db.insert(rolePermissions).values({
      roleId: operatorRole!.id,
      permissionId: basePerm.get('staff.manage')!,
    });
    await database!.db
      .insert(staffRoles)
      .values([
        ...accounts.map((account) => ({ staffAccountId: account.id, roleId: storeReadRole!.id })),
        { staffAccountId: operatorId, roleId: operatorRole!.id },
      ]);
    await database!.db.insert(staffDataScopes).values([
      { staffAccountId: operatorId, scopeType: 'GLOBAL', scopeId: null },
      { staffAccountId: actorId, scopeType: 'STORE', scopeId: storeAId },
      { staffAccountId: storeStaffId, scopeType: 'STORE', scopeId: storeBId },
      { staffAccountId: reviewerId, scopeType: 'STORE', scopeId: storeAId },
    ]);
    const systemRows = (
      await database!.db.execute(
        sql`select system_identifier::text as sysid from pg_control_system()`,
      )
    ).rows as Array<{ sysid: string }>;
    const provisionerPath = fileURLToPath(
      new URL('../provision-meiping-import-authority.mjs', import.meta.url),
    );
    const provisionerSha = createHash('sha256').update(readFileSync(provisionerPath)).digest('hex');
    const provisionerEnv = {
      ...process.env,
      DATABASE_URL: owned!.url,
      TEST_DATABASE_URL: owned!.url,
      MEIPING_GRANT_MODE: 'GRANT',
      MEIPING_GRANT_OPERATOR: 'http.test',
      MEIPING_GRANT_OPERATOR_ACCOUNT_ID: operatorId,
      MEIPING_GRANT_APPROVAL_ID: '123456',
      MEIPING_GRANT_APPROVAL_EXPIRES_EPOCH: String(Math.floor(Date.now() / 1000) + 3600),
      MEIPING_GRANT_APPROVED_SCRIPT_SHA256: provisionerSha,
      MEIPING_GRANT_STORE_ID: storeAId,
      MEIPING_GRANT_IMPORT_OPERATOR_ACCOUNT_ID: actorId,
      MEIPING_GRANT_IMPORT_OPERATOR_LOGIN: accounts[0]!.loginIdentifier,
      MEIPING_GRANT_APPROVER_ACCOUNT_ID: reviewerId,
      MEIPING_GRANT_APPROVER_LOGIN: accounts[2]!.loginIdentifier,
      MEIPING_GRANT_EXPECTED_DATABASE: owned!.databaseName,
      MEIPING_GRANT_EXPECTED_SYSTEM_IDENTIFIER: systemRows[0]?.sysid ?? '',
    };
    const runProvisioner = (overrides: Record<string, string> = {}) =>
      spawnSync(
        process.execPath,
        ['--conditions=development', '--import', 'tsx/esm', provisionerPath],
        { encoding: 'utf8', env: { ...provisionerEnv, ...overrides } },
      );
    const grant = runProvisioner();
    expect(grant.status, grant.stderr).toBe(0);

    const report: MeipingPreflightReport = {
      sourceType: 'MEIPING_XLS',
      sourceChecksum: '9'.repeat(64),
      sourceStoreId: storeAId,
      sourceStoreCode: `HTTP-A-${suffix}`,
      inventoryApproval: 'PENDING_ADMIN_REVIEW',
      totalRows: 1,
      matchedRows: 0,
      createCandidateRows: 1,
      exceptionRows: 0,
      metadataWarningRows: 0,
      blockingRows: 0,
      saleBlockedRows: 0,
      assumedInventoryRows: 1,
      sourceCountRows: 0,
      invalidSourceCountRows: 0,
      plannedInventoryTotal: 1,
      exceptionReportCsv: '',
      rows: [
        {
          sourceRowNumber: 2,
          rawColumns: { title: 'HTTP-only book' },
          sourceCategory: '图书',
          sourceCategoryType: 'BOOK',
          sourceIdentifiers: {
            bookCode: null,
            internalCode: null,
            barcode: 'STORE-BARCODE-ONLY',
            isbn: '9780306406157',
          },
          normalized: {
            title: 'HTTP-only book',
            author: 'HTTP author',
            publisher: null,
            priceMinor: 1000,
          },
          plannedInventory: 1,
          inventoryBasis: 'ASSUMED_PENDING_STOCKTAKE',
          matchStatus: 'UNMATCHED_REVIEW',
          disposition: 'CREATE_CANDIDATE',
          issues: [],
          metadataWarnings: [],
          blockingIssues: [],
          saleBlocked: [],
        },
      ],
    };
    const [session] = await database!.db
      .insert(meipingReviewSessions)
      .values({
        storeId: storeAId,
        sourceChecksum: '9'.repeat(64),
        status: 'DRAFT',
        report: report as Record<string, unknown>,
        createdByStaffAccountId: actorId,
      })
      .returning({ id: meipingReviewSessions.id });
    created.session = session!.id;
    await database!.db.insert(meipingReviewDecisions).values({
      sessionId: session!.id,
      sourceRowNumber: 2,
      action: 'CREATE_DRAFT',
      countedQuantity: 0,
      updatedByStaffAccountId: actorId,
    });

    const sessions = new StaffSessionService(sessionSecret, 300);
    const authorization = new StaffAuthorizationService(
      new DrizzleStaffAuthorizationRepository(database!.db),
      sessions,
    );
    const app = buildApp({
      logger: false,
      staffAuth: new StaffAuthService(
        new DrizzleStaffAccountRepository(database!.db),
        new ScryptPasswordHasher(),
        sessions,
      ),
      staffAuthorization: authorization,
    });
    registerMeipingApplyRoutes(app, {
      apply: new MeipingApplyService(database!.db, false),
      staffAuthorization: authorization,
      stores: new StoreNetworkService(database!.db),
    });
    registerInventoryOperationsRoutes(app, {
      operations: new InventoryOperationsService(database!.db),
      staffAuthorization: authorization,
    });
    const login = async (loginIdentifier: string) => {
      const response = await app.inject({
        method: 'POST',
        url: '/api/v1/staff/auth/login',
        payload: { loginIdentifier, password },
      });
      expect(response.statusCode).toBe(200);
      return response.json<{ session: { token: string } }>().session.token;
    };
    const tokenA = await login(accounts[0]!.loginIdentifier);
    const tokenReviewer = await login(accounts[2]!.loginIdentifier);

    // The temporary import identities hold only Meiping permissions, never
    // general inventory writes. A real stock-writing endpoint must reject them
    // and leave inventory and the ledger unchanged.
    const inventoryState = async () =>
      (
        await database!.db.execute(sql`
          select
            (select count(*)::int from inventory_transactions) as transactions,
            (select coalesce(sum(on_hand), 0)::int from store_inventory) as on_hand,
            (select count(*)::int from stocktakes) as stocktakes,
            (select count(*)::int from goods_receipts) as goods_receipts
        `)
      ).rows;
    const inventoryBefore = await inventoryState();
    for (const token of [tokenA, tokenReviewer]) {
      const unauthorizedReceiptPost = await app.inject({
        method: 'POST',
        url: `/api/v1/staff/inventory/goods-receipts/${randomUUID()}/post`,
        headers: { authorization: `Bearer ${token}` },
      });
      expect(unauthorizedReceiptPost.statusCode).toBe(403);
      const unauthorizedStocktake = await app.inject({
        method: 'POST',
        url: '/api/v1/staff/inventory/stocktakes',
        headers: { authorization: `Bearer ${token}` },
        payload: { storeId: storeAId, notes: null, skuIds: [randomUUID()] },
      });
      expect(unauthorizedStocktake.statusCode).toBe(403);
    }
    expect(await inventoryState()).toEqual(inventoryBefore);
    const queryA = `?storeId=${storeAId}`;
    const queryB = `?storeId=${storeBId}`;
    const preview = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/migrations/meiping/review-sessions/${session!.id}/import-preview${queryA}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(preview.statusCode).toBe(200);
    const batchId = preview.json<{ batchId: string }>().batchId;
    created.batch = batchId;
    for (const request of [
      {
        method: 'GET' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}${queryA}`,
      },
      {
        method: 'POST' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/approve${queryA}`,
      },
    ]) {
      const response = await app.inject({
        ...request,
        headers: { authorization: `Bearer ${tokenA}` },
      });
      expect(response.statusCode).toBe(request.method === 'GET' ? 200 : 403);
    }
    const crossStoreRequests = [
      {
        method: 'GET' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}${queryB}`,
        token: tokenA,
        label: 'operator GET other store',
      },
      {
        method: 'GET' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}${queryB}`,
        token: tokenReviewer,
        label: 'approver GET other store',
      },
      {
        method: 'POST' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/approve${queryB}`,
        token: tokenReviewer,
        label: 'approver approve other store',
      },
      {
        method: 'POST' as const,
        url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/execute${queryB}`,
        token: tokenA,
        label: 'operator execute other store',
      },
    ];
    for (const request of crossStoreRequests) {
      const response = await app.inject({
        method: request.method,
        url: request.url,
        headers: { authorization: `Bearer ${request.token}` },
      });
      expect(response.statusCode, request.label).toBe(403);
    }
    const approved = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/approve${queryA}`,
      headers: { authorization: `Bearer ${tokenReviewer}` },
    });
    expect(approved.statusCode).toBe(200);
    const disabledExecute = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/execute${queryA}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(disabledExecute.statusCode).toBe(409);
    const disabledBody = disabledExecute.json<{ error?: { code?: string } }>();
    expect(disabledBody.error?.code).toBe('EXECUTION_DISABLED');
    const approverExecute = await app.inject({
      method: 'POST',
      url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}/execute${queryA}`,
      headers: { authorization: `Bearer ${tokenReviewer}` },
    });
    expect(approverExecute.statusCode).toBe(403);

    const retire = runProvisioner({ MEIPING_GRANT_MODE: 'RETIRE' });
    expect(retire.status, retire.stderr).toBe(0);
    const oldSession = await app.inject({
      method: 'GET',
      url: `/api/v1/staff/migrations/meiping/import-batches/${batchId}${queryA}`,
      headers: { authorization: `Bearer ${tokenA}` },
    });
    expect(oldSession.statusCode).toBe(401);
    const tokenAfterRetire = await login(accounts[0]!.loginIdentifier);
    const meAfterRetire = await app.inject({
      method: 'GET',
      url: '/api/v1/staff/me',
      headers: { authorization: `Bearer ${tokenAfterRetire}` },
    });
    expect(meAfterRetire.statusCode).toBe(200);
    const meBody = meAfterRetire.json<{ permissions?: string[] }>();
    expect([...(meBody.permissions ?? [])].sort()).toEqual(['stores.read']);
    await app.close();
  });
});
