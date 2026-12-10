import { useEffect, useRef, useState } from 'react';
import {
  approveMeipingImport,
  executeMeipingImport,
  getMeipingImportBatch,
  previewMeipingImport,
  type MeipingImportBatch,
  type MeipingImportPlan,
  type MeipingImportPreview,
} from './meiping-review-api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export function planSignature(plan: MeipingImportPlan): string {
  return JSON.stringify(plan);
}

/** A loaded batch must belong to this store/session and the trusted checksum. */
export function validateLoadedBatch(
  batch: MeipingImportBatch,
  expected: { storeId: string; sessionId: string; sourceChecksum: string },
): string | null {
  if (batch.storeId !== expected.storeId) return '批次不属于当前门店，已拒绝。';
  if (batch.reviewSessionId !== expected.sessionId) return '批次不属于当前审核 session，已拒绝。';
  if (!batch.sourceChecksum || batch.sourceChecksum !== expected.sourceChecksum)
    return '批次源文件校验和与当前审核不一致，已拒绝。';
  if (batch.status !== 'PREVIEW' && batch.status !== 'APPROVED')
    return `批次状态为 ${batch.status}，当前不可批准或执行。`;
  return null;
}

/** Re-read before a write: refuse if the persisted status moved. */
export function staleBatchProblem(
  latest: MeipingImportBatch,
  expected: 'PREVIEW' | 'APPROVED',
): string | null {
  if (latest.status !== expected)
    return `批次状态已变为 ${latest.status}，请重新核对；未执行操作。`;
  return null;
}

export function planChanged(loadedSignature: string, latest: MeipingImportBatch): boolean {
  return loadedSignature !== planSignature(latest.plan);
}

export function batchToPreview(batch: MeipingImportBatch): MeipingImportPreview {
  const status: MeipingImportPreview['status'] =
    batch.status === 'PREVIEW'
      ? 'PREVIEW'
      : batch.status === 'APPROVED'
        ? 'APPROVED'
        : batch.status === 'SUCCEEDED'
          ? 'SUCCEEDED'
          : batch.status === 'EXECUTING'
            ? 'EXECUTING'
            : 'FAILED';
  return {
    batchId: batch.id,
    created: false,
    status,
    plan: batch.plan,
    canExecute: batch.canExecute,
  };
}

export function canApprovePreview(
  preview: MeipingImportPreview | null,
  canApprove: boolean,
): boolean {
  return Boolean(canApprove && preview?.status === 'PREVIEW');
}

export function canExecutePreview(
  preview: MeipingImportPreview | null,
  canExecute: boolean,
): boolean {
  // canExecute prop = role permission; preview.canExecute = server execution switch.
  return Boolean(canExecute && preview?.status === 'APPROVED' && preview.canExecute);
}

export function MeipingImportApprovalPanel({
  token,
  storeId,
  sessionId,
  sourceChecksum,
  canPreview,
  canApprove,
  canExecute,
}: {
  token: string;
  storeId: string;
  sessionId: string;
  sourceChecksum: string;
  canPreview: boolean;
  canApprove: boolean;
  canExecute: boolean;
}) {
  const [preview, setPreview] = useState<MeipingImportPreview | null>(null);
  const [loadedPlan, setLoadedPlan] = useState<string | null>(null);
  const [batchIdInput, setBatchIdInput] = useState('');
  const [loadedChecksum, setLoadedChecksum] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const requestSequence = useRef(0);

  useEffect(() => {
    // A different store/session/identity invalidates any loaded batch.
    requestSequence.current += 1;
    setPreview(null);
    setLoadedPlan(null);
    setLoadedChecksum('');
    setBatchIdInput('');
    setStatus('');
  }, [token, storeId, sessionId, sourceChecksum]);

  function clearActionable(message: string) {
    setPreview(null);
    setLoadedPlan(null);
    setLoadedChecksum('');
    setStatus(message);
  }

  async function readBatch(batchId: string): Promise<MeipingImportBatch | null> {
    const sequence = ++requestSequence.current;
    try {
      const batch = await getMeipingImportBatch(token, storeId, batchId);
      if (sequence !== requestSequence.current) return null;
      const problem = validateLoadedBatch(batch, { storeId, sessionId, sourceChecksum });
      if (problem) {
        clearActionable(problem);
        return null;
      }
      return batch;
    } catch (error) {
      if (sequence !== requestSequence.current) return null;
      clearActionable(error instanceof Error ? error.message : '批次读取失败');
      return null;
    }
  }

  async function runPreview() {
    setBusy(true);
    setStatus('正在生成导入预览…');
    try {
      const created = await previewMeipingImport(token, storeId, sessionId);
      if (!created.batchId) {
        clearActionable('预览响应缺少批次，已拒绝。');
        return;
      }
      const latest = await readBatch(created.batchId);
      if (!latest) return;
      setPreview(batchToPreview(latest));
      setLoadedPlan(planSignature(latest.plan));
      setLoadedChecksum(latest.sourceChecksum);
      setStatus('预览已保存。仅独立最终批准后才可能执行。');
    } catch (error) {
      clearActionable(error instanceof Error ? error.message : '预览失败');
    } finally {
      setBusy(false);
    }
  }

  async function loadExistingBatch() {
    const batchId = batchIdInput.trim();
    if (!UUID.test(batchId)) {
      clearActionable('请输入有效的批次 UUID。');
      return;
    }
    setBusy(true);
    setStatus('正在按批次 UUID 读取最新状态…');
    const batch = await readBatch(batchId);
    if (batch) {
      setPreview(batchToPreview(batch));
      setLoadedPlan(planSignature(batch.plan));
      setLoadedChecksum(batch.sourceChecksum);
      setStatus(`已载入批次 ${batch.id}（状态 ${batch.status}）。请核对后操作。`);
    }
    setBusy(false);
  }

  async function refresh(expected: 'PREVIEW' | 'APPROVED') {
    if (!preview || !loadedPlan) return null;
    const latest = await readBatch(preview.batchId);
    if (!latest) return null;
    if (planChanged(loadedPlan, latest)) {
      clearActionable('批次计划已变化，请重新载入并核对。');
      return null;
    }
    const stale = staleBatchProblem(latest, expected);
    if (stale) {
      setPreview(batchToPreview(latest));
      setStatus(stale);
      return null;
    }
    return latest;
  }

  async function approve() {
    if (!canApprovePreview(preview, canApprove)) return;
    setBusy(true);
    try {
      const latest = await refresh('PREVIEW');
      if (!latest) return;
      await approveMeipingImport(token, storeId, latest.id);
      const persisted = await readBatch(latest.id);
      if (persisted) setPreview(batchToPreview(persisted));
      setStatus('已记录独立最终导入批准；执行仍受角色权限与服务端开关限制。');
    } catch (error) {
      clearActionable(error instanceof Error ? error.message : '批准失败');
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    if (!canExecutePreview(preview, canExecute)) return;
    setBusy(true);
    try {
      const latest = await refresh('APPROVED');
      if (!latest) return;
      await executeMeipingImport(token, storeId, latest.id);
      const persisted = await readBatch(latest.id);
      if (persisted?.status === 'SUCCEEDED') {
        setPreview(batchToPreview(persisted));
        setStatus('导入执行完成，已读取服务器终态。');
      } else {
        clearActionable('执行结果不确定，请按批次 UUID 查询结果，不要自动重试。');
      }
    } catch (error) {
      clearActionable(
        (error instanceof Error ? error.message : '执行失败') +
          '；结果可能不确定，请先查询批次，不要重试。',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel meiping-import-approval" aria-labelledby="meiping-import-title">
      <span className="badge">安全导入 · 独立批准</span>
      <h3 id="meiping-import-title">导入预览与对账</h3>
      <p>
        这里读取已保存的审核决定和纠错版本。纠错 ACCEPTED 不等于整批授权；执行默认关闭，且不使用
        Excel 推断库存。
      </p>
      {(canApprove || canExecute) && (
        <div className="meiping-batch-loader">
          <label>
            已有批次 UUID
            <input
              value={batchIdInput}
              disabled={busy}
              placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
              onChange={(event) => setBatchIdInput(event.target.value)}
            />
          </label>
          <button className="secondary" disabled={busy} onClick={() => void loadExistingBatch()}>
            {busy ? '处理中…' : '载入已有批次'}
          </button>
          <small>按批次 UUID 重新读取服务器最新状态，避免使用旧页面。</small>
        </div>
      )}
      <div className="meiping-summary">
        <div>
          <strong>{preview?.plan.totalRows ?? '—'}</strong>
          <span>源行</span>
        </div>
        <div>
          <strong>{preview?.plan.includedRows ?? '—'}</strong>
          <span>待写入</span>
        </div>
        <div>
          <strong>{preview?.plan.excludedRows ?? '—'}</strong>
          <span>排除</span>
        </div>
        <div>
          <strong>
            {preview?.plan.rows.reduce((sum, row) => sum + row.countedQuantity, 0) ?? '—'}
          </strong>
          <span>人工盘点数量</span>
        </div>
        <div>
          <strong>{preview?.status ?? '—'}</strong>
          <span>批次状态</span>
        </div>
      </div>
      {loadedChecksum && (
        <p className="meiping-status">
          源文件校验和：<code>{loadedChecksum}</code>
        </p>
      )}
      {preview?.plan.counts && (
        <div className="meiping-summary" aria-label="实际数据库解析结果">
          <div>
            <strong>{preview.plan.counts.newBooks}</strong>
            <span>新增图书</span>
          </div>
          <div>
            <strong>{preview.plan.counts.reusedBooks}</strong>
            <span>复用图书</span>
          </div>
          <div>
            <strong>{preview.plan.counts.newSkus}</strong>
            <span>新增 SKU</span>
          </div>
          <div>
            <strong>{preview.plan.counts.reusedSkus}</strong>
            <span>复用 SKU</span>
          </div>
          <div>
            <strong>{preview.plan.counts.inventoryConflicts}</strong>
            <span>库存冲突</span>
          </div>
          <div>
            <strong>{preview.plan.counts.duplicateRisks}</strong>
            <span>重复匹配风险</span>
          </div>
        </div>
      )}
      {preview?.plan.conflicts.length ? (
        <p className="form-error">
          存在 {preview.plan.conflicts.length} 条冲突，必须人工处理后重新预览。
        </p>
      ) : null}
      <div className="button-row">
        {canPreview && (
          <button className="secondary" disabled={busy} onClick={() => void runPreview()}>
            {busy ? '处理中…' : '生成 Dry Run 预览'}
          </button>
        )}
        {canApprovePreview(preview, canApprove) && (
          <button className="button-primary" disabled={busy} onClick={() => void approve()}>
            记录独立最终批准
          </button>
        )}
        {canExecutePreview(preview, canExecute) && (
          <button className="button-primary" disabled={busy} onClick={() => void execute()}>
            执行隔离导入
          </button>
        )}
      </div>
      {status && (
        <p className="meiping-status" role="status">
          {status}
        </p>
      )}
      <small>
        导入只包含图书主数据、SKU 和当前人工盘点库存，不包含会员、订单、财务或历史租借。
      </small>
    </section>
  );
}
