import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MeipingImportApprovalPanel,
  batchToPreview,
  canApprovePreview,
  canExecutePreview,
  planChanged,
  planSignature,
  staleBatchProblem,
  validateLoadedBatch,
} from './meiping-import-approval-panel';
import type { MeipingImportBatch } from './meiping-review-api';

const store = '00000000-0000-4000-8000-000000000001';
const session = '00000000-0000-4000-8000-000000000002';
const checksum = 'a'.repeat(64);

function batch(overrides: Partial<MeipingImportBatch> = {}): MeipingImportBatch {
  return {
    id: '00000000-0000-4000-8000-000000000003',
    reviewSessionId: session,
    storeId: store,
    sourceChecksum: checksum,
    status: 'PREVIEW',
    plan: {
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

  it('validates a loaded batch against store, session, trusted checksum and status', () => {
    expect(validateLoadedBatch(batch(), context)).toBeNull();
    expect(
      validateLoadedBatch(batch({ storeId: '00000000-0000-4000-8000-000000000099' }), context),
    ).toContain('门店');
    expect(
      validateLoadedBatch(
        batch({ reviewSessionId: '00000000-0000-4000-8000-000000000098' }),
        context,
      ),
    ).toContain('session');
    expect(validateLoadedBatch(batch({ sourceChecksum: 'b'.repeat(64) }), context)).toContain(
      '校验和',
    );
    expect(validateLoadedBatch(batch({ status: 'SUCCEEDED' }), context)).toContain('不可批准');
  });

  it('detects stale persisted status and changed plans before a write', () => {
    expect(staleBatchProblem(batch(), 'PREVIEW')).toBeNull();
    expect(staleBatchProblem(batch({ status: 'APPROVED' }), 'PREVIEW')).toContain('状态已变');
    expect(staleBatchProblem(batch({ status: 'APPROVED' }), 'APPROVED')).toBeNull();
    expect(staleBatchProblem(batch(), 'APPROVED')).toContain('状态已变');

    const loaded = planSignature(batch().plan);
    expect(planChanged(loaded, batch())).toBe(false);
    expect(
      planChanged(
        loaded,
        batch({
          plan: {
            totalRows: 3,
            includedRows: 3,
            excludedRows: 0,
            conflicts: [],
            rows: [{ countedQuantity: 1 }],
          } as unknown as MeipingImportBatch['plan'],
        }),
      ),
    ).toBe(true);
  });

  it('maps every persisted status truthfully, never EXECUTING/FAILED/SUCCEEDED to PREVIEW', () => {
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
    expect(
      canExecutePreview(batchToPreview(batch({ status: 'EXECUTING', canExecute: true })), true),
    ).toBe(false);
  });
});
