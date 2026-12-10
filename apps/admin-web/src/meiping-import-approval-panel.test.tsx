import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MeipingImportApprovalPanel,
  batchToPreview,
  staleBatchProblem,
  validateLoadedBatch,
} from './meiping-import-approval-panel';
import type { MeipingImportBatch } from './meiping-review-api';

const store = '00000000-0000-4000-8000-000000000001';
const session = '00000000-0000-4000-8000-000000000002';

function batch(overrides: Partial<MeipingImportBatch> = {}): MeipingImportBatch {
  return {
    id: '00000000-0000-4000-8000-000000000003',
    reviewSessionId: session,
    storeId: store,
    sourceChecksum: 'a'.repeat(64),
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

describe('Meiping import approval panel', () => {
  it('exposes dry-run and independent approval actions without implying automatic import', () => {
    const html = renderToStaticMarkup(
      <MeipingImportApprovalPanel
        token="test"
        storeId={store}
        sessionId={session}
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

  it('validates a loaded batch against the exact store, session, checksum and status', () => {
    expect(validateLoadedBatch(batch(), { storeId: store, sessionId: session })).toBeNull();
    expect(
      validateLoadedBatch(batch({ storeId: '00000000-0000-4000-8000-000000000099' }), {
        storeId: store,
        sessionId: session,
      }),
    ).toContain('门店');
    expect(
      validateLoadedBatch(batch({ reviewSessionId: '00000000-0000-4000-8000-000000000098' }), {
        storeId: store,
        sessionId: session,
      }),
    ).toContain('session');
    expect(
      validateLoadedBatch(batch({ sourceChecksum: '' }), { storeId: store, sessionId: session }),
    ).toContain('校验和');
    expect(
      validateLoadedBatch(batch({ status: 'SUCCEEDED' }), { storeId: store, sessionId: session }),
    ).toContain('不可批准');
  });

  it('detects a stale persisted status before approve or execute', () => {
    expect(staleBatchProblem(batch(), 'PREVIEW')).toBeNull();
    expect(staleBatchProblem(batch({ status: 'APPROVED' }), 'PREVIEW')).toContain('状态已变');
    expect(staleBatchProblem(batch({ status: 'APPROVED' }), 'APPROVED')).toBeNull();
    expect(staleBatchProblem(batch(), 'APPROVED')).toContain('状态已变');
  });

  it('maps the persisted batch to the preview view without inventing a creation flag', () => {
    const view = batchToPreview(batch());
    expect(view.batchId).toBe(batch().id);
    expect(view.created).toBe(false);
    expect(view.plan.totalRows).toBe(2);
  });
});
