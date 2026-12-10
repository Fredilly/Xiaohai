import { useState } from 'react';
import {
  approveMeipingImport,
  executeMeipingImport,
  getMeipingImportBatch,
  previewMeipingImport,
  type MeipingImportBatch,
  type MeipingImportPreview,
} from './meiping-review-api';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

/** A loaded batch must belong to this store/session and be actionable. */
export function validateLoadedBatch(
  batch: MeipingImportBatch,
  expected: { storeId: string; sessionId: string },
): string | null {
  if (batch.storeId !== expected.storeId) return '批次不属于当前门店，已拒绝。';
  if (batch.reviewSessionId !== expected.sessionId) return '批次不属于当前审核 session，已拒绝。';
  if (!batch.sourceChecksum) return '批次缺少源文件校验和，已拒绝。';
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

export function batchToPreview(batch: MeipingImportBatch): MeipingImportPreview {
  return {
    batchId: batch.id,
    created: false,
    status:
      batch.status === 'APPROVED'
        ? 'APPROVED'
        : batch.status === 'SUCCEEDED'
          ? 'SUCCEEDED'
          : 'PREVIEW',
    plan: batch.plan,
    canExecute: batch.canExecute,
  };
}

export function MeipingImportApprovalPanel({
  token,
  storeId,
  sessionId,
  canPreview,
  canApprove,
  canExecute,
}: {
  token: string;
  storeId: string;
  sessionId: string;
  canPreview: boolean;
  canApprove: boolean;
  canExecute: boolean;
}) {
  const [preview, setPreview] = useState<MeipingImportPreview | null>(null);
  const [batchIdInput, setBatchIdInput] = useState('');
  const [loadedChecksum, setLoadedChecksum] = useState('');
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function runPreview() {
    setBusy(true);
    setStatus('正在生成导入预览…');
    try {
      setPreview(await previewMeipingImport(token, storeId, sessionId));
      setLoadedChecksum('');
      setStatus('预览已保存。仅独立最终批准后才可能执行。');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '预览失败');
    } finally {
      setBusy(false);
    }
  }

  async function loadExistingBatch() {
    const batchId = batchIdInput.trim();
    if (!UUID.test(batchId)) {
      setStatus('请输入有效的批次 UUID。');
      return;
    }
    setBusy(true);
    setStatus('正在按批次 UUID 读取最新状态…');
    try {
      const batch = await getMeipingImportBatch(token, storeId, batchId);
      const problem = validateLoadedBatch(batch, { storeId, sessionId });
      if (problem) {
        setPreview(null);
        setLoadedChecksum('');
        setStatus(problem);
        return;
      }
      setPreview(batchToPreview(batch));
      setLoadedChecksum(batch.sourceChecksum);
      setStatus(`已载入批次 ${batch.id}（状态 ${batch.status}）。请核对后操作。`);
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '批次读取失败');
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!preview) return;
    setBusy(true);
    try {
      const latest = await getMeipingImportBatch(token, storeId, preview.batchId);
      const stale = staleBatchProblem(latest, 'PREVIEW');
      if (stale) {
        setPreview(batchToPreview(latest));
        setStatus(stale);
        return;
      }
      await approveMeipingImport(token, storeId, latest.id);
      setPreview(batchToPreview({ ...latest, status: 'APPROVED', canExecute: true }));
      setStatus('已记录独立最终导入批准；仍需执行开关开启后才能写入。');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '批准失败');
    } finally {
      setBusy(false);
    }
  }

  async function execute() {
    if (!preview) return;
    setBusy(true);
    try {
      const latest = await getMeipingImportBatch(token, storeId, preview.batchId);
      const stale = staleBatchProblem(latest, 'APPROVED');
      if (stale) {
        setPreview(batchToPreview(latest));
        setStatus(stale);
        return;
      }
      await executeMeipingImport(token, storeId, latest.id);
      setStatus('导入执行完成，已生成对账结果。');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : '执行失败');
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
        {canApprove && preview && (
          <button className="button-primary" disabled={busy} onClick={() => void approve()}>
            记录独立最终批准
          </button>
        )}
        {canExecute && preview?.canExecute && (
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
