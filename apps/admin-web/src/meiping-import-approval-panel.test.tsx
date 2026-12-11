import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MeipingImportApprovalPanel,
  actionStatusProblem,
  batchToPreview,
  canApprovePreview,
  canExecutePreview,
  planChanged,
  planSignature,
  refreshBatchForWrite,
  staleBatchProblem,
  validateBatchIdentity,
} from './meiping-import-approval-panel';
import type { MeipingImportBatch } from './meiping-review-api';

const store = '00000000-0000-4000-8000-000000000001';
const session = '00000000-0000-4000-8000-000000000002';
const batchId = '00000000-0000-4000-8000-000000000003';
const checksum = 'a'.repeat(64);

function batch(overrides: Partial<MeipingImportBatch> = {}): MeipingImportBatch {
  return {
    id: batchId,
    reviewSessionId: session,
    storeId: store,
    sourceChecksum: checksum,
    status: 'PREVIEW',
    plan: {
      storeId: store,
      sourceChecksum: checksum,
      totalRows: 2,
      includedRows: 2,
      excludedRows: 0,
      conflicts: [],
      rows: [{ countedQuantity: 1 }],
    } as unknown as MeipingImportBatch['plan'],
    result: null,
    approvedByStaffAccountId: null,
    canExecute: false,
    ...overrides,
  };
}

const context = { storeId: store, sessionId: session, sourceChecksum: checksum };

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('Meiping import approval panel', () => {
  it('exposes dry-run and independent approval actions without implying automatic import', () => {
    const html = renderToStaticMarkup(
      <MeipingImportApprovalPanel
        token="test"
        storeId={store}
        sessionId={session}
        sourceChecksum={checksum}
        canPreview
        canApprove
        canExecute={false}
      />,
    );
    expect(html).toContain('生成 Dry Run 预览');
    expect(html).not.toContain('记录独立最终批准');
    expect(html).toContain('纠错 ACCEPTED 不等于整批授权');
    expect(html).not.toContain('执行隔离导入');
    expect(html).toContain('载入已有批次');
  });

  it('lets an approve-only identity load a batch without preview permission', () => {
    const html = renderToStaticMarkup(
      <MeipingImportApprovalPanel
        token="test"
        storeId={store}
        sessionId={session}
        sourceChecksum={checksum}
        canPreview={false}
        canApprove
        canExecute={false}
      />,
    );
    expect(html).toContain('载入已有批次');
    expect(html).not.toContain('生成 Dry Run 预览');
  });

  it('validates exact batch id, store, session, trusted checksum and plan context', () => {
    expect(validateBatchIdentity(batch(), batchId, context)).toBeNull();
    expect(
      validateBatchIdentity(batch(), '00000000-0000-4000-8000-000000000099', context),
    ).toContain('UUID');
    expect(
      validateBatchIdentity(
        batch({ storeId: '00000000-0000-4000-8000-000000000099' }),
        batchId,
        context,
      ),
    ).toContain('门店');
    expect(
      validateBatchIdentity(
        batch({ reviewSessionId: '00000000-0000-4000-8000-000000000098' }),
        batchId,
        context,
      ),
    ).toContain('session');
    expect(
      validateBatchIdentity(batch({ sourceChecksum: 'b'.repeat(64) }), batchId, context),
    ).toContain('校验和');
    expect(
      validateBatchIdentity(
        batch({ plan: { ...batch().plan, storeId: '00000000-0000-4000-8000-000000000099' } }),
        batchId,
        context,
      ),
    ).toContain('门店');
  });

  it('reads terminal states but never allows them to be approved or executed', () => {
    for (const status of ['SUCCEEDED', 'EXECUTING', 'FAILED'] as const) {
      const terminal = batch({ status });
      expect(validateBatchIdentity(terminal, batchId, context)).toBeNull();
      expect(actionStatusProblem(terminal, 'APPROVE')).toContain('不能批准');
      expect(actionStatusProblem(terminal, 'EXECUTE')).toContain('不能执行');
    }
    expect(actionStatusProblem(batch(), 'APPROVE')).toBeNull();
    expect(
      actionStatusProblem(batch({ status: 'APPROVED', canExecute: true }), 'EXECUTE'),
    ).toBeNull();
    expect(
      actionStatusProblem(batch({ status: 'APPROVED', canExecute: false }), 'EXECUTE'),
    ).toContain('开关已关闭');
  });

  it('detects stale persisted status and changed plans before a write', () => {
    expect(staleBatchProblem(batch(), 'PREVIEW')).toBeNull();
    expect(staleBatchProblem(batch({ status: 'APPROVED' }), 'PREVIEW')).toContain('状态已变');

    const loaded = planSignature(batch().plan);
    expect(planChanged(loaded, batch())).toBe(false);
    expect(planChanged(loaded, batch({ plan: { ...batch().plan, totalRows: 3 } }))).toBe(true);
  });

  it('maps every persisted status truthfully, never terminal states to PREVIEW', () => {
    expect(batchToPreview(batch({ status: 'PREVIEW' })).status).toBe('PREVIEW');
    expect(batchToPreview(batch({ status: 'APPROVED' })).status).toBe('APPROVED');
    expect(batchToPreview(batch({ status: 'EXECUTING' })).status).toBe('EXECUTING');
    expect(batchToPreview(batch({ status: 'FAILED' })).status).toBe('FAILED');
    expect(batchToPreview(batch({ status: 'SUCCEEDED' })).status).toBe('SUCCEEDED');
  });

  it('gates approve on PREVIEW and execute on APPROVED plus role and server switch', () => {
    expect(canApprovePreview(batchToPreview(batch()), true)).toBe(true);
    expect(canApprovePreview(batchToPreview(batch({ status: 'APPROVED' })), true)).toBe(false);
    expect(canApprovePreview(batchToPreview(batch()), false)).toBe(false);

    const approved = batchToPreview(batch({ status: 'APPROVED', canExecute: true }));
    expect(canExecutePreview(approved, true)).toBe(true);
    expect(canExecutePreview(approved, false)).toBe(false);
    expect(
      canExecutePreview(batchToPreview(batch({ status: 'APPROVED', canExecute: false })), true),
    ).toBe(false);
  });

  it('does not return a batch after the async context is invalidated', async () => {
    let current = true;
    const pending = deferred<MeipingImportBatch>();
    const result = refreshBatchForWrite({
      getBatch: () => pending.promise,
      requestedBatchId: batchId,
      expected: context,
      loadedPlan: planSignature(batch().plan),
      expectedStatus: 'PREVIEW',
      isCurrent: () => current,
    });
    current = false;
    pending.resolve(batch());
    await expect(result).resolves.toEqual({ kind: 'STALE' });
  });

  it('blocks a changed plan, changed status, wrong id or failed read before a write', async () => {
    const base = {
      requestedBatchId: batchId,
      expected: context,
      loadedPlan: planSignature(batch().plan),
      expectedStatus: 'PREVIEW' as const,
      isCurrent: () => true,
    };
    const planChange = await refreshBatchForWrite({
      ...base,
      getBatch: () => Promise.resolve(batch({ plan: { ...batch().plan, totalRows: 9 } })),
    });
    expect(planChange.kind).toBe('BLOCKED');
    expect(planChange.kind === 'BLOCKED' && planChange.message).toContain('计划已变化');

    const statusChange = await refreshBatchForWrite({
      ...base,
      getBatch: () => Promise.resolve(batch({ status: 'APPROVED' })),
    });
    expect(statusChange.kind).toBe('BLOCKED');

    const wrongId = await refreshBatchForWrite({
      ...base,
      getBatch: () => Promise.resolve(batch({ id: '00000000-0000-4000-8000-000000000099' })),
    });
    expect(wrongId.kind).toBe('BLOCKED');

    const readFailure = await refreshBatchForWrite({
      ...base,
      getBatch: () => Promise.reject(new Error('network down')),
    });
    expect(readFailure.kind).toBe('BLOCKED');
  });
});
