import { useEffect, useMemo, useState } from 'react';
import type { StaffMeResponse } from '@xiaohai/contracts';
import { displayStatus } from './display';
import { HqInventoryWorkflows } from './hq-inventory-workflows';
import { HqStoreOrganizationEditor } from './hq-store-organization-editor';
import {
  loadHqFulfillment,
  loadHqInventory,
  loadHqInventoryAlerts,
  loadHqInventoryTransactions,
  loadHqRentals,
  loadHqStores,
  loadHqSuppliers,
} from './hq-operations-api';

export type HqOperationsMode = 'stores' | 'inventory' | 'rental' | 'fulfillment';

type StoresResult = Awaited<ReturnType<typeof loadHqStores>>;
type InventoryResult = Awaited<ReturnType<typeof loadHqInventory>>;
type AlertsResult = Awaited<ReturnType<typeof loadHqInventoryAlerts>>;
type TransactionsResult = Awaited<ReturnType<typeof loadHqInventoryTransactions>>;
type SuppliersResult = Awaited<ReturnType<typeof loadHqSuppliers>>;
type RentalsResult = Awaited<ReturnType<typeof loadHqRentals>>;
type FulfillmentResult = Awaited<ReturnType<typeof loadHqFulfillment>>;

const modeMeta: Record<
  HqOperationsMode,
  { title: string; description: string; permission: string }
> = {
  stores: {
    title: '组织 / 门店',
    description: '读取服务端授权范围内的区域与门店运营上下文。',
    permission: 'stores.read',
  },
  inventory: {
    title: '库存 / 进销存',
    description: '查看库存余额、低库存预警、库存流水，并在授权范围内执行采购、收货、盘点和调拨。',
    permission: 'inventory.read',
  },
  rental: {
    title: '租借',
    description: '查看授权范围内的预约、借出、归还和逾期记录。',
    permission: 'rental.read',
  },
  fulfillment: {
    title: '自提 / 配送',
    description: '查看订单履约、自提和配送状态。',
    permission: 'fulfillment.read',
  },
};

export function HqOperationsManager({
  token,
  me,
  mode,
}: {
  token: string;
  me: StaffMeResponse;
  mode: HqOperationsMode;
}) {
  const permissions = useMemo(() => new Set(me.permissions), [me.permissions]);
  const meta = modeMeta[mode];
  const allowed = permissions.has(meta.permission);
  const canReadStores = permissions.has('stores.read');
  const canManageStores = permissions.has('stores.manage');
  const canReadSuppliers = permissions.has('procurement.manage');
  const [stores, setStores] = useState<StoresResult | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [inventory, setInventory] = useState<InventoryResult | null>(null);
  const [alerts, setAlerts] = useState<AlertsResult | null>(null);
  const [transactions, setTransactions] = useState<TransactionsResult | null>(null);
  const [suppliers, setSuppliers] = useState<SuppliersResult | null>(null);
  const [rentals, setRentals] = useState<RentalsResult | null>(null);
  const [fulfillment, setFulfillment] = useState<FulfillmentResult | null>(null);
  const [status, setStatus] = useState('');
  const [sectionErrors, setSectionErrors] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!canReadStores) {
      setStores(null);
      setSelectedStoreId('');
      return;
    }
    let cancelled = false;
    void loadHqStores(token)
      .then((result) => {
        if (!cancelled) setStores(result);
      })
      .catch((error: unknown) => {
        if (!cancelled) setStatus(error instanceof Error ? error.message : 'STORE_LOAD_FAILED');
      });
    return () => {
      cancelled = true;
    };
  }, [canReadStores, refreshKey, token]);

  useEffect(() => {
    if (!allowed) return;
    let cancelled = false;
    setLoading(true);
    setStatus('');
    // A new store/refresh must never leave the previous scope's data visible.
    setInventory(null);
    setAlerts(null);
    setTransactions(null);
    setSuppliers(null);
    setRentals(null);
    setFulfillment(null);
    setSectionErrors({});

    async function attempt<T>(key: string, run: () => Promise<T>): Promise<T | null> {
      try {
        return await run();
      } catch (error) {
        if (!cancelled) {
          setSectionErrors((current) => ({
            ...current,
            [key]: error instanceof Error ? error.message : 'LOAD_FAILED',
          }));
        }
        return null;
      }
    }

    async function load() {
      if (mode === 'stores') return;
      if (mode === 'inventory') {
        const inventoryResult = await attempt('inventory', () =>
          loadHqInventory(token, selectedStoreId || undefined),
        );
        if (cancelled) return;
        if (inventoryResult) setInventory(inventoryResult);
        if (selectedStoreId) {
          await Promise.all([
            attempt('alerts', () => loadHqInventoryAlerts(token, selectedStoreId)).then((value) => {
              if (!cancelled && value) setAlerts(value);
            }),
            attempt('transactions', () => loadHqInventoryTransactions(token, selectedStoreId)).then(
              (value) => {
                if (!cancelled && value) setTransactions(value);
              },
            ),
          ]);
        }
        if (canReadSuppliers) {
          const suppliersResult = await attempt('suppliers', () => loadHqSuppliers(token));
          if (!cancelled && suppliersResult) setSuppliers(suppliersResult);
        }
        return;
      }
      if (mode === 'rental') {
        const result = await attempt('rental', () =>
          loadHqRentals(token, selectedStoreId || undefined),
        );
        if (!cancelled && result) setRentals(result);
        return;
      }
      const result = await attempt('fulfillment', () =>
        loadHqFulfillment(token, selectedStoreId || undefined),
      );
      if (!cancelled && result) setFulfillment(result);
    }

    void load().finally(() => {
      if (!cancelled) setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [allowed, canReadSuppliers, mode, refreshKey, selectedStoreId, token]);

  if (!allowed) {
    return (
      <section className="panel preview">
        <span className="badge">无当前权限</span>
        <h2>{meta.title}</h2>
        <p>当前账号没有查看此模块的权限。</p>
      </section>
    );
  }

  return (
    <>
      <section className="panel">
        <h2>{meta.title}</h2>
        <p>{meta.description}</p>
        <div className="filter-bar">
          {stores && mode !== 'stores' && (
            <label>
              门店筛选
              <select
                value={selectedStoreId}
                onChange={(event) => setSelectedStoreId(event.target.value)}
              >
                <option value="">全部授权范围</option>
                {stores.stores
                  .filter((store) => store.operationalStatus === 'ACTIVE')
                  .map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} · {store.city}
                    </option>
                  ))}
              </select>
            </label>
          )}
          {!canReadStores && mode !== 'stores' && <p>显示当前账号可查看的记录。</p>}
          {loading && <p>加载中…</p>}
          {status && (
            <p role="alert">
              加载失败，请稍后重试。
              <button onClick={() => setRefreshKey((value) => value + 1)}>重试</button>
            </p>
          )}
        </div>
      </section>
      {mode === 'stores' && (
        <>
          <StoresView stores={stores} />
          {canManageStores && (
            <HqStoreOrganizationEditor
              token={token}
              stores={stores?.stores ?? []}
              onRefresh={() => setRefreshKey((value) => value + 1)}
            />
          )}
        </>
      )}
      {mode === 'inventory' && (
        <>
          <InventoryView
            inventory={inventory}
            alerts={alerts}
            transactions={transactions}
            suppliers={suppliers}
            selectedStoreId={selectedStoreId}
            canReadSuppliers={canReadSuppliers}
            loadFailed={!loading && inventory === null && Boolean(sectionErrors.inventory)}
            errors={sectionErrors}
            onRetry={() => setRefreshKey((value) => value + 1)}
          />
          <HqInventoryWorkflows
            key={selectedStoreId || 'all'}
            token={token}
            me={me}
            storeId={selectedStoreId}
            stores={stores?.stores ?? []}
            balances={inventory?.items ?? []}
            suppliers={suppliers?.suppliers ?? []}
            onSupplierCreated={(supplier) =>
              setSuppliers((current) => ({
                suppliers: [...(current?.suppliers ?? []), supplier],
              }))
            }
            onRefresh={() => setRefreshKey((value) => value + 1)}
          />
        </>
      )}
      {mode === 'rental' &&
        (sectionErrors.rental ? (
          <p role="alert">
            租借记录加载失败。
            <button onClick={() => setRefreshKey((value) => value + 1)}>重试</button>
          </p>
        ) : (
          <RentalView rentals={rentals} />
        ))}
      {mode === 'fulfillment' &&
        (sectionErrors.fulfillment ? (
          <p role="alert">
            履约记录加载失败。
            <button onClick={() => setRefreshKey((value) => value + 1)}>重试</button>
          </p>
        ) : (
          <FulfillmentView fulfillment={fulfillment} />
        ))}
    </>
  );
}

function StoresView({ stores }: { stores: StoresResult | null }) {
  return (
    <section className="panel">
      <h3>授权门店</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>门店</th>
              <th>编码</th>
              <th>区域</th>
              <th>城市</th>
              <th>运营状态</th>
              <th>归属</th>
            </tr>
          </thead>
          <tbody>
            {stores?.stores.map((store) => (
              <tr key={store.id}>
                <td>
                  <strong>{store.name}</strong>
                </td>
                <td>{store.code}</td>
                <td>{store.region.name}</td>
                <td>{store.city}</td>
                <td>
                  <span className="badge">{displayStatus(store.operationalStatus)}</span>
                </td>
                <td>{store.franchisee?.name ?? '直营'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {stores?.stores.length === 0 && <p>当前授权范围内没有可见门店。</p>}
    </section>
  );
}

function InventoryView({
  inventory,
  alerts,
  transactions,
  suppliers,
  selectedStoreId,
  canReadSuppliers,
  loadFailed,
  errors,
  onRetry,
}: {
  inventory: InventoryResult | null;
  alerts: AlertsResult | null;
  transactions: TransactionsResult | null;
  suppliers: SuppliersResult | null;
  selectedStoreId: string;
  canReadSuppliers: boolean;
  loadFailed: boolean;
  errors: Record<string, string>;
  onRetry: () => void;
}) {
  const available = inventory?.items.reduce((sum, item) => sum + item.available, 0) ?? 0;
  return (
    <>
      <section className="panel">
        <h3>库存余额</h3>
        {inventory === null ? (
          loadFailed ? (
            <p className="form-error" role="alert">
              库存加载失败，未显示数量。
              <button className="secondary" onClick={onRetry}>
                重试
              </button>
            </p>
          ) : (
            <p className="muted">正在加载库存…</p>
          )
        ) : (
          <p>
            SKU：{inventory.items.length} · 可用库存：{available}
          </p>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>图书 / SKU</th>
                <th>编码</th>
                <th>当前库存</th>
                <th>已占用</th>
                <th>可用</th>
              </tr>
            </thead>
            <tbody>
              {inventory?.items.slice(0, 24).map((item) => (
                <tr key={`${item.storeId}:${item.skuId}`}>
                  <td>
                    <strong>{item.skuName}</strong>
                  </td>
                  <td>{item.skuCode}</td>
                  <td>{item.onHand}</td>
                  <td>{item.reserved}</td>
                  <td>{item.available}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {inventory?.items.length === 0 && <p>暂无库存记录。</p>}
        {(inventory?.items.length ?? 0) > 24 && <p>仅展示前 24 条记录，请使用门店筛选缩小范围。</p>}
      </section>
      {selectedStoreId && (
        <section className="panel">
          <h3>门店预警与库存流水</h3>
          {errors.alerts && <p className="form-error">预警加载失败：{errors.alerts}</p>}
          {errors.transactions && (
            <p className="form-error">库存流水加载失败：{errors.transactions}</p>
          )}
          <p>
            低库存 / 缺货：
            {alerts === null ? (errors.alerts ? '加载失败' : '加载中…') : alerts.alerts.length}
          </p>
          <p>
            最近库存流水：
            {transactions === null
              ? errors.transactions
                ? '加载失败'
                : '加载中…'
              : transactions.transactions.length}
          </p>
        </section>
      )}
      <section className="panel">
        <h3>采购上下文</h3>
        {canReadSuppliers ? (
          <p>当前可查看供应商：{suppliers?.suppliers.length ?? 0}</p>
        ) : (
          <p>当前账号没有采购管理权限。</p>
        )}
      </section>
    </>
  );
}

function RentalView({ rentals }: { rentals: RentalsResult | null }) {
  return (
    <section className="panel">
      <h3>租借记录</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>租借单号</th>
              <th>门店</th>
              <th>图书数量</th>
              <th>状态</th>
            </tr>
          </thead>
          <tbody>
            {rentals?.items.slice(0, 30).map((rental) => (
              <tr key={rental.id}>
                <td>
                  <strong>{rental.rentalNumber}</strong>
                </td>
                <td>{rental.storeName}</td>
                <td>{rental.items.length}</td>
                <td>
                  <span className="badge">
                    {rental.isOverdue ? '已逾期' : displayStatus(rental.status)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(rentals?.items.length ?? 0) > 30 && <p>仅展示前 30 条记录，请按门店筛选。</p>}
      {rentals?.items.length === 0 && <p>当前范围没有租借记录。</p>}
    </section>
  );
}

function FulfillmentView({ fulfillment }: { fulfillment: FulfillmentResult | null }) {
  return (
    <section className="panel">
      <h3>订单履约</h3>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>订单号</th>
              <th>门店</th>
              <th>履约方式</th>
              <th>订单状态</th>
              <th>履约状态</th>
            </tr>
          </thead>
          <tbody>
            {fulfillment?.items.slice(0, 30).map((item) => (
              <tr key={item.orderId}>
                <td>
                  <strong>{item.orderNumber}</strong>
                </td>
                <td>{item.store.name}</td>
                <td>{displayStatus(item.method)}</td>
                <td>{displayStatus(item.orderStatus)}</td>
                <td>
                  <span className="badge">
                    {displayStatus(item.pickup?.status ?? item.delivery?.status ?? 'PENDING')}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(fulfillment?.items.length ?? 0) > 30 && <p>仅展示前 30 条记录，请按门店筛选。</p>}
      {fulfillment?.items.length === 0 && <p>当前范围没有履约记录。</p>}
    </section>
  );
}
