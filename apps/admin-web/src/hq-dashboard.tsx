import { useEffect, useMemo, useState } from 'react';
import type { StaffMeResponse } from '@xiaohai/contracts';
import {
  loadHqFulfillment,
  loadHqInventory,
  loadHqRentals,
  loadHqStores,
} from './hq-operations-api';
import { buildHqDashboardSummary, type HqDashboardSummary } from './hq-dashboard-summary';
import type { ModulePreview } from './mock-data';

type Props = {
  token: string;
  me: StaffMeResponse;
  modules: ModulePreview[];
};

const emptySummary: HqDashboardSummary = {
  storeCount: null,
  inventorySkuCount: null,
  inventoryAvailable: null,
  activeRentalCount: null,
  overdueRentalCount: null,
  pendingFulfillmentCount: null,
};

export function HqDashboard({ token, me, modules }: Props) {
  const permissions = useMemo(() => new Set(me.permissions), [me.permissions]);
  const [summary, setSummary] = useState<HqDashboardSummary>(emptySummary);
  const [failures, setFailures] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [retryKey, setRetryKey] = useState(0);
  const canViewStores = permissions.has('stores.read');
  const canViewInventory = permissions.has('inventory.read');
  const canViewRentals = permissions.has('rental.read');
  const canViewFulfillment = permissions.has('fulfillment.read');
  const hasMetrics = canViewStores || canViewInventory || canViewRentals;
  const hasAttention = canViewRentals || canViewFulfillment;
  const failureNames: Record<string, string> = {
    stores: '门店',
    inventory: '库存',
    rental: '租借',
    fulfillment: '履约',
  };

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setSummary(emptySummary);
    setFailures([]);

    async function load() {
      const next: Parameters<typeof buildHqDashboardSummary>[0] = {};
      const errors: string[] = [];
      const tasks: Promise<void>[] = [];

      if (permissions.has('stores.read')) {
        tasks.push(
          loadHqStores(token)
            .then((result) => {
              next.storeCount = result.stores.length;
            })
            .catch(() => {
              errors.push('stores');
            }),
        );
      }

      if (permissions.has('inventory.read')) {
        tasks.push(
          loadHqInventory(token)
            .then((result) => {
              next.inventory = result.items;
            })
            .catch(() => {
              errors.push('inventory');
            }),
        );
      }

      if (permissions.has('rental.read')) {
        tasks.push(
          loadHqRentals(token)
            .then((result) => {
              next.rentals = result.items;
            })
            .catch(() => {
              errors.push('rental');
            }),
        );
      }

      if (permissions.has('fulfillment.read')) {
        tasks.push(
          loadHqFulfillment(token)
            .then((result) => {
              next.fulfillment = result.items;
            })
            .catch(() => {
              errors.push('fulfillment');
            }),
        );
      }

      await Promise.all(tasks);
      if (!cancelled) {
        setSummary(buildHqDashboardSummary(next));
        setFailures(errors);
      }
    }

    void load().finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [permissions, token, retryKey]);

  return (
    <>
      <section className="hero">
        <div>
          <h2>今天需要关注什么</h2>
          <p>这里只显示当前账号可以查看的运营数据和功能。</p>
          <p>如需其他功能，请联系管理员确认账号权限。</p>
        </div>
      </section>

      {(hasMetrics || hasAttention) && loading && <p role="status">正在读取运营数据…</p>}
      {failures.length > 0 && (
        <section className="panel">
          <p role="alert">
            部分数据暂时无法读取：{failures.map((name) => failureNames[name] ?? name).join('、')}
          </p>
          <button onClick={() => setRetryKey((value) => value + 1)}>重试</button>
        </section>
      )}

      {hasAttention && (
        <section className="panel dashboard-attention">
          <h3>待处理事项</h3>
          <div className="attention-list">
            <Attention
              label="待处理履约"
              value={summary.pendingFulfillmentCount}
              target="fulfillment"
              enabled={canViewFulfillment}
            />
            <Attention
              label="逾期租借"
              value={summary.overdueRentalCount}
              target="rental"
              enabled={canViewRentals}
            />
          </div>
        </section>
      )}

      {hasMetrics && (
        <section className="panel">
          <h3>运营概况</h3>
          <div className="dashboard-metrics">
            {canViewStores && <Metric label="可见门店" value={summary.storeCount} />}
            {canViewInventory && (
              <>
                <Metric label="库存 SKU" value={summary.inventorySkuCount} />
                <Metric label="可用库存" value={summary.inventoryAvailable} />
              </>
            )}
            {canViewRentals && <Metric label="进行中租借" value={summary.activeRentalCount} />}
          </div>
        </section>
      )}
      {!hasMetrics && !hasAttention && <p>当前账号没有运营数据查看权限。</p>}
      <section className="panel">
        <h3>工作入口</h3>
        <div className="dashboard-links">
          {modules.slice(1).map((item) => (
            <button
              key={item.key}
              onClick={() => {
                window.location.hash = `#/${item.key}`;
              }}
            >
              <strong>{item.label}</strong>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function Metric({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="dashboard-metric">
      <strong>{value === null ? '—' : value}</strong>
      <span>{label}</span>
      {value === null && <small>暂无可用数据</small>}
    </div>
  );
}

function Attention({
  label,
  value,
  target,
  enabled,
}: {
  label: string;
  value: number | null;
  target: string;
  enabled: boolean;
}) {
  if (!enabled) return null;
  return (
    <button
      className="attention-row"
      onClick={() => {
        window.location.hash = `#/${target}`;
      }}
    >
      <span>{label}</span>
      <strong>{value === null ? '—' : value}</strong>
      <span aria-hidden="true">查看 →</span>
    </button>
  );
}
