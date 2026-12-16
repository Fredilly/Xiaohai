import { useEffect, useState, type FormEvent } from 'react';
import type { StaffStore } from '@xiaohai/contracts/stores';
import { createHqRegion, createHqStore, loadHqRegions, updateHqStore } from './hq-operations-api';

export function HqStoreOrganizationEditor({
  token,
  stores,
  onRefresh,
}: {
  token: string;
  stores: StaffStore[];
  onRefresh: () => void;
}) {
  const [regions, setRegions] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const [status, setStatus] = useState('');
  const selectedStore = stores.find((store) => store.id === selectedStoreId) ?? null;

  async function refreshRegions() {
    const result = await loadHqRegions(token);
    setRegions(result.regions.map((region) => ({ id: region.id, name: region.name })));
  }

  useEffect(() => {
    let active = true;
    void loadHqRegions(token)
      .then((result) => {
        if (active) {
          setRegions(result.regions.map((region) => ({ id: region.id, name: region.name })));
        }
      })
      .catch(() => {
        if (active) setStatus('区域列表加载失败，请刷新后重试。');
      });
    return () => {
      active = false;
    };
  }, [token]);

  async function createRegion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      setStatus('正在创建区域…');
      const created = await createHqRegion(token, {
        code: required(data, 'code'),
        name: required(data, 'name'),
        countryCode: required(data, 'countryCode'),
        countryName: required(data, 'countryName'),
        operationalStatus: 'ACTIVE',
        displayOrder: integer(data, 'displayOrder'),
      });
      form.reset();
      await refreshRegions();
      setStatus(`区域 ${created.name} 已创建。`);
    } catch (error) {
      setStatus(message(error, '区域创建失败'));
    }
  }

  async function createStore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      setStatus('正在创建门店…');
      const created = await createHqStore(token, {
        code: required(data, 'code'),
        regionId: required(data, 'regionId'),
        franchiseeId: null,
        name: required(data, 'name'),
        countryCode: required(data, 'countryCode'),
        countryName: required(data, 'countryName'),
        city: required(data, 'city'),
        timezone: required(data, 'timezone'),
        addressLine: required(data, 'addressLine'),
        latitude: number(data, 'latitude'),
        longitude: number(data, 'longitude'),
        phone: optional(data, 'phone'),
        openingHoursText: optional(data, 'openingHoursText'),
        services: list(data, 'services'),
        operationalStatus: 'ACTIVE',
      });
      form.reset();
      onRefresh();
      setSelectedStoreId(created.id);
      setStatus(`门店 ${created.name} 已创建。`);
    } catch (error) {
      setStatus(message(error, '门店创建失败'));
    }
  }

  async function updateStore(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedStore) return;
    const data = new FormData(event.currentTarget);
    try {
      setStatus('正在更新门店资料…');
      const updated = await updateHqStore(token, selectedStore.id, {
        name: required(data, 'name'),
        countryCode: required(data, 'countryCode'),
        countryName: required(data, 'countryName'),
        city: required(data, 'city'),
        timezone: required(data, 'timezone'),
        addressLine: required(data, 'addressLine'),
        latitude: number(data, 'latitude'),
        longitude: number(data, 'longitude'),
        phone: optional(data, 'phone'),
        openingHoursText: optional(data, 'openingHoursText'),
        services: list(data, 'services'),
        operationalStatus: data.get('operationalStatus') === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      });
      onRefresh();
      setStatus(`门店 ${updated.name} 已更新。`);
    } catch (error) {
      setStatus(message(error, '门店更新失败'));
    }
  }

  return (
    <section className="panel">
      <h3>门店建档与资料维护</h3>
      <p className="muted">
        仅总部全局账号可创建区域、创建门店或变更门店身份资料。创建后仍需单独配置员工角色、门店范围、商品与库存。
      </p>
      {status && <p role="status">{status}</p>}
      <div className="module-grid">
        <form className="ops-form" onSubmit={(event) => void createRegion(event)}>
          <h4>新建区域</h4>
          <input name="code" required maxLength={64} placeholder="区域编码" />
          <input name="name" required maxLength={160} placeholder="区域名称" />
          <input name="countryCode" required maxLength={8} defaultValue="CN" />
          <input name="countryName" required maxLength={160} defaultValue="中国" />
          <input name="displayOrder" type="number" min={0} max={100000} defaultValue={0} />
          <button>创建区域</button>
        </form>

        <form className="ops-form" onSubmit={(event) => void createStore(event)}>
          <h4>新建直营门店</h4>
          <input name="code" required maxLength={64} placeholder="门店编码" />
          <input name="name" required maxLength={160} placeholder="门店名称" />
          <select name="regionId" required defaultValue="">
            <option value="" disabled>
              选择区域
            </option>
            {regions.map((region) => (
              <option key={region.id} value={region.id}>
                {region.name}
              </option>
            ))}
          </select>
          <StoreFields />
          <button disabled={!regions.length}>创建门店</button>
        </form>
      </div>

      <label>
        维护已有门店
        <select
          value={selectedStoreId}
          onChange={(event) => setSelectedStoreId(event.target.value)}
        >
          <option value="">请选择门店</option>
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
              {store.operationalStatus === 'INACTIVE' ? '（已停用）' : ''}
            </option>
          ))}
        </select>
      </label>
      {selectedStore && (
        <form
          key={selectedStore.id}
          className="ops-form"
          onSubmit={(event) => void updateStore(event)}
        >
          <input name="name" required maxLength={160} defaultValue={selectedStore.name} />
          <StoreFields store={selectedStore} />
          <label>
            运营状态
            <select name="operationalStatus" defaultValue={selectedStore.operationalStatus}>
              <option value="ACTIVE">营业</option>
              <option value="INACTIVE">停用</option>
            </select>
          </label>
          <button>保存门店资料</button>
        </form>
      )}
    </section>
  );
}

function StoreFields({ store }: { store?: StaffStore }) {
  return (
    <>
      <input
        name="countryCode"
        required
        maxLength={8}
        defaultValue={store?.countryCode ?? 'CN'}
        placeholder="国家代码"
      />
      <input
        name="countryName"
        required
        maxLength={160}
        defaultValue={store?.countryName ?? '中国'}
        placeholder="国家"
      />
      <input name="city" required maxLength={160} defaultValue={store?.city} placeholder="城市" />
      <input
        name="timezone"
        required
        maxLength={80}
        defaultValue={store?.timezone ?? 'Asia/Shanghai'}
        placeholder="时区"
      />
      <input
        name="addressLine"
        required
        maxLength={500}
        defaultValue={store?.addressLine}
        placeholder="详细地址"
      />
      <input
        name="latitude"
        required
        type="number"
        step="any"
        min={-90}
        max={90}
        defaultValue={store?.latitude}
        placeholder="纬度"
      />
      <input
        name="longitude"
        required
        type="number"
        step="any"
        min={-180}
        max={180}
        defaultValue={store?.longitude}
        placeholder="经度"
      />
      <input
        name="phone"
        maxLength={80}
        defaultValue={store?.phone ?? ''}
        placeholder="联系电话（可选）"
      />
      <input
        name="openingHoursText"
        maxLength={500}
        defaultValue={store?.openingHoursText ?? ''}
        placeholder="营业时间（可选）"
      />
      <input
        name="services"
        defaultValue={store?.services.join(', ') ?? ''}
        placeholder="服务项目，逗号分隔"
      />
    </>
  );
}

function required(data: FormData, key: string) {
  const value = data.get(key);
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${key} 不能为空`);
  return value.trim();
}

function optional(data: FormData, key: string) {
  const value = data.get(key);
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function number(data: FormData, key: string) {
  const value = Number(required(data, key));
  if (!Number.isFinite(value)) throw new Error(`${key} 必须是有效数字`);
  return value;
}

function integer(data: FormData, key: string) {
  const value = number(data, key);
  if (!Number.isInteger(value)) throw new Error(`${key} 必须是整数`);
  return value;
}

function list(data: FormData, key: string) {
  const value = data.get(key);
  if (typeof value !== 'string') return [];
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function message(error: unknown, fallback: string) {
  return error instanceof Error ? `${fallback}：${error.message}` : fallback;
}
