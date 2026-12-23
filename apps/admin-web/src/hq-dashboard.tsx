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
  const [refreshKey, setRefreshKey] = useState(0);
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
  }, [permissions, refreshKey, token]);

  const canReadStores = permissions.has('stores.read');
  const canReadInventory = permissions.has('inventory.read');
  const canReadRentals = permissions.has('rental.read');
  const canReadFulfillment = permissions.has('fulfillment.read');
  const links = modules.filter((item) => item.key !== 'dashboard');

  return (
    <>
      <section className="panel">
        <h3>工作入口</h3>
        <p className="muted">
          这里只显示当前账号可使用的功能。如找不到所需功能，请退出并切换到已授权的账号，或联系管理员。
        </p>
        <div className="dashboard-links">
          {links.map((item) => (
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
      {(canReadStores || canReadInventory || canReadRentals || canReadFulfillment) && (
        <>
          {loading && <p role="status">正在读取运营数据…</p>}
          {failures.length > 0 && (
            <section className="panel" role="alert">
              <p>
                部分数据暂时无法读取：{failures.map((name) => failureNames[name] ?? name).join('、')}
              </p>
              <button onClick={() => setRefreshKey((value) => value + 1)}>重试</button>
            </section>
          )}
          {(canReadRentals || canReadFulfillment) && (
            <section className="panel dashboard-attention">
              <h3>待处理事项</h3>
              <div className="attention-list">
                <Attention
                  label="待处理履约"
                  value={loading ? null : summary.pendingFulfillmentCount}
                  target="fulfillment"
                  enabled={canReadFulfillment}
                />
                <Attention
                  label="逾期租借"
                  value={loading ? null : summary.overdueRentalCount}
                  target="rental"
                  enabled={canReadRentals}
                />
              </div>
            </section>
          )}
          {(canReadStores || canReadInventory || canReadRentals) && (
            <section className="panel">
              <h3>运营概况</h3>
              <div className="dashboard-metrics">
                {canReadStores && (
                  <Metric label="可见门店" value={loading ? null : summary.storeCount} />
                )}
                {canReadInventory && (
                  <>
                    <Metric label="库存 SKU" value={loading ? null : summary.inventorySkuCount} />
                    <Metric label="可用库存" value={loading ? null : summary.inventoryAvailable} />
                  </>
                )}
                {canReadRentals && (
                  <Metric label="进行中租借" value={loading ? null : summary.activeRentalCount} />
                )}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}

function Metric({ label, value }: { label: string; value: number | null }) {
  return (
    <div className="dashboard-metric">
      <strong>{value === null ? '—' : value}</strong>
      <span>{label}</span>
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
