import { useTranslation } from './language';
import { useEffect, useMemo, useState } from 'react';
import type { StaffMeResponse } from '@xiaohai/contracts';
import type { StaffStore } from '@xiaohai/contracts/stores';
import { loadFulfillment } from './fulfillment-api';
import { loadInventory } from './inventory-api';
import { loadInventoryAlerts } from './operations-api';
import { loadRentals } from './rental-api';
import { visibleStoreModules } from './mock-data';
import { summarizeDashboard, type DashboardSummary } from './dashboard-summary';

type Props = {
  token: string;
  me: StaffMeResponse;
  currentStore: StaffStore | null;
};

const emptySummary: DashboardSummary = {
  inventorySkus: null,
  availableUnits: null,
  lowStock: null,
  outOfStock: null,
  openFulfillment: null,
  pickupWaiting: null,
  deliveryActive: null,
  activeRentals: null,
  overdueRentals: null,
};

export function DashboardPanel({ token, me, currentStore }: Props) {
  const t = useTranslation();
  const [summary, setSummary] = useState<DashboardSummary>(emptySummary);
  const [status, setStatus] = useState('请选择可访问门店');

  const canInventory = me.permissions.includes('inventory.read');
  const canFulfillment = me.permissions.includes('fulfillment.read');
  const canRental = me.permissions.includes('rental.read');

  useEffect(() => {
    if (!currentStore) {
      setSummary(emptySummary);
      setStatus('当前账号没有可访问门店');
      return;
    }

    let active = true;
    setStatus('正在加载实时运营摘要…');
    void Promise.allSettled([
      canInventory ? loadInventory(token, currentStore.id) : Promise.resolve(null),
      canInventory ? loadInventoryAlerts(token, currentStore.id) : Promise.resolve(null),
      canFulfillment ? loadFulfillment(token, currentStore.id) : Promise.resolve(null),
      canRental ? loadRentals(token, currentStore.id) : Promise.resolve(null),
    ]).then((results) => {
      if (!active) return;
      const [inventory, alerts, fulfillment, rentals] = results;
      setSummary(
        summarizeDashboard({
          inventory: inventory.status === 'fulfilled' ? inventory.value : null,
          alerts: alerts.status === 'fulfilled' ? alerts.value : null,
          fulfillment: fulfillment.status === 'fulfilled' ? fulfillment.value : null,
          rentals: rentals.status === 'fulfilled' ? rentals.value : null,
        }),
      );
      const failed = results.filter((result) => result.status === 'rejected').length;
      setStatus(failed ? `部分运营数据加载失败（${failed} 项）` : '实时运营摘要已更新');
    });

    return () => {
      active = false;
    };
  }, [canFulfillment, canInventory, canRental, currentStore, token]);

  const metrics = useMemo(
    () => [
      {
        label: '可售库存',
        value: summary.availableUnits,
        detail: summary.inventorySkus === null ? '暂无库存数据' : `${summary.inventorySkus} 个 SKU`,
        target: 'inventory',
      },
      {
        label: '低库存',
        value: summary.lowStock,
        detail: summary.outOfStock === null ? '暂无库存数据' : `其中缺货 ${summary.outOfStock}`,
        target: 'operations',
      },
      {
        label: '待履约',
        value: summary.openFulfillment,
        detail:
          summary.pickupWaiting === null || summary.deliveryActive === null
            ? '暂无订单数据'
            : `自提 ${summary.pickupWaiting} · 配送 ${summary.deliveryActive}`,
        target: 'orders',
      },
      {
        label: '进行中租借',
        value: summary.activeRentals,
        detail: summary.overdueRentals === null ? '暂无租借数据' : `逾期 ${summary.overdueRentals}`,
        target: 'rental',
      },
    ],
    [summary],
  );

  const visibleModules = useMemo(
    () => visibleStoreModules(me.permissions).filter((item) => item.key !== 'dashboard'),
    [me.permissions],
  );
  const visibleTargets = useMemo(
    () => new Set<string>(visibleModules.map((item) => item.key)),
    [visibleModules],
  );

  return (
    <>
      <section className="hero">
        <h2>{currentStore ? `${currentStore.name} 工作台` : t('尚未分配可用门店')}</h2>
        <p>
          {currentStore
            ? `${currentStore.city} · ${currentStore.addressLine}`
            : t('请使用门店员工账号登录，或联系管理员确认门店权限。')}
        </p>
      </section>

      <p className="dashboard-status" role="status">
        {t(status)}
      </p>

      <section className="metric-grid" aria-label={t('门店实时运营摘要')}>
        {metrics.map((metric) => (
          <button
            key={metric.target}
            disabled={!visibleTargets.has(metric.target)}
            title={
              !visibleTargets.has(metric.target) ? t('当前账号没有此模块的访问权限') : undefined
            }
            onClick={() => {
              window.location.hash = `#/${metric.target}`;
            }}
          >
            <span>{t(metric.label)}</span>
            <strong>{metric.value === null ? '—' : metric.value}</strong>
            <small>{t(metric.detail)}</small>
          </button>
        ))}
      </section>

      <section className="quick-grid">
        {visibleModules.map((item) => (
          <button
            key={item.key}
            onClick={() => {
              window.location.hash = `#/${item.key}`;
            }}
          >
            <strong>{t(item.label)}</strong>
            <span>{t(item.description)}</span>
          </button>
        ))}
      </section>
    </>
  );
}
