import { StrictMode, useEffect, useMemo, useState, type FormEvent } from 'react';
import { createRoot } from 'react-dom/client';
import type { StaffMeResponse } from '@xiaohai/contracts';
import type { StaffStore } from '@xiaohai/contracts/stores';
import './styles.css';
import { getStaffMe, loginStaff } from './staff-auth';
import { loadStaffStores } from './stores-api';
import { resolveStoreRoute } from './store-route';
import { BookSearchPanel } from './book-search-panel';
import { StoreCatalogPanel } from './store-catalog-panel';
import { CatalogCorrectionPanel } from './catalog-correction-panel';
import { InventoryPanel } from './inventory-panel';
import { RentalPanel } from './rental-panel';
import { FulfillmentPanel } from './fulfillment-panel';
import { OperationsPanel } from './operations-panel';
import { DashboardPanel } from './dashboard-panel';
import { MeipingReviewPanel } from './meiping-review-panel';
import { RouteAccessNotice } from './route-access-notice';

import { installSessionExpiryInterceptor } from './session-expiry';

const tokenKey = 'staff_session_token';
const selectedStoreKey = 'staff_selected_store_id';

function Login({ onSignedIn }: { onSignedIn: (token: string) => void }) {
  const [status, setStatus] = useState('请使用 Staff Account 登录');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const loginIdentifier = form.get('loginIdentifier');
    const password = form.get('password');
    if (typeof loginIdentifier !== 'string' || typeof password !== 'string') return;
    setBusy(true);
    try {
      const result = await loginStaff(loginIdentifier, password);
      sessionStorage.setItem(tokenKey, result.session.token);
      onSignedIn(result.session.token);
    } catch {
      setStatus('登录失败，请检查账号、密码与 API 状态');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <span className="eyebrow">PANGZHU STORE</span>
        <h1>胖竹门店工作台</h1>
        <p>登录后进入门店工作台。门店范围与权限始终由服务端授权上下文决定。</p>
        <form onSubmit={(event) => void submit(event)}>
          <label>
            登录账号
            <input name="loginIdentifier" autoComplete="username" required minLength={3} />
          </label>
          <label>
            密码
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
            />
          </label>
          <button disabled={busy}>{busy ? '登录中…' : '进入工作台'}</button>
        </form>
        <p role="status">{status}</p>
      </section>
    </main>
  );
}

function Shell({
  me,
  token,
  onLogout,
}: {
  me: StaffMeResponse;
  token: string;
  onLogout: () => void;
}) {
  const [active, setActive] = useState(window.location.hash.replace('#/', '') || 'dashboard');
  const [stores, setStores] = useState<StaffStore[]>([]);
  const [storeId, setStoreId] = useState('');
  const [storeStatus, setStoreStatus] = useState('正在加载授权门店…');

  useEffect(() => {
    const sync = () => setActive(window.location.hash.replace('#/', '') || 'dashboard');
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);

  useEffect(() => {
    let activeRequest = true;
    void loadStaffStores(token)
      .then((result) => {
        if (!activeRequest || sessionStorage.getItem(tokenKey) !== token) return;
        const activeStores = result.stores.filter((store) => store.operationalStatus === 'ACTIVE');
        setStores(activeStores);
        const saved = sessionStorage.getItem(selectedStoreKey) ?? '';
        const next = activeStores.some((store) => store.id === saved)
          ? saved
          : (activeStores[0]?.id ?? '');
        setStoreId(next);
        if (next) sessionStorage.setItem(selectedStoreKey, next);
        else sessionStorage.removeItem(selectedStoreKey);
        setStoreStatus(activeStores.length ? '' : '当前账号没有可访问门店');
      })
      .catch((error: unknown) => {
        if (!activeRequest || sessionStorage.getItem(tokenKey) !== token) return;
        setStores([]);
        setStoreId('');
        sessionStorage.removeItem(selectedStoreKey);
        setStoreStatus(error instanceof Error ? `门店加载失败：${error.message}` : '门店加载失败');
      });
    return () => {
      activeRequest = false;
    };
  }, [token]);

  const route = useMemo(() => resolveStoreRoute(active, me.permissions), [active, me.permissions]);
  const { current, deniedModule, module, visibleModules } = route;
  const currentStore = stores.find((store) => store.id === storeId) ?? null;

  const chooseStore = (nextStoreId: string) => {
    if (!stores.some((store) => store.id === nextStoreId)) return;
    setStoreId(nextStoreId);
    sessionStorage.setItem(selectedStoreKey, nextStoreId);
  };

  return (
    <div className="shell">
      <aside>
        <div className="brand">
          <strong>胖竹书店</strong>
          <span>门店工作台</span>
        </div>
        <nav aria-label="门店模块">
          {visibleModules.map((item) => (
            <button
              key={item.key}
              className={item.key === current ? 'active' : ''}
              onClick={() => {
                window.location.hash = `#/${item.key}`;
              }}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </aside>
      <main className="workspace">
        <header>
          <div>
            <span className="eyebrow">STORE WORKSPACE</span>
            <h1>{module.label}</h1>
          </div>
          <div className="workspace-actions">
            <label className="store-picker">
              当前门店
              <select
                value={storeId}
                disabled={!stores.length}
                onChange={(event) => chooseStore(event.target.value)}
              >
                {!stores.length && <option value="">无可用门店</option>}
                {stores
                  .filter((store) => store.operationalStatus === 'ACTIVE')
                  .map((store) => (
                    <option key={store.id} value={store.id}>
                      {store.name} · {store.city}
                    </option>
                  ))}
              </select>
            </label>
            <div className="identity">
              <span>{me.staff.loginIdentifier}</span>
              <button onClick={onLogout}>退出</button>
            </div>
          </div>
        </header>
        {storeStatus && <p className="store-status">{storeStatus}</p>}
        {deniedModule && <RouteAccessNotice module={deniedModule} />}
        {current === 'dashboard' ? (
          <DashboardPanel token={token} me={me} currentStore={currentStore} />
        ) : current === 'books' ? (
          currentStore ? (
            <BookSearchPanel storeId={currentStore.id} storeName={currentStore.name} />
          ) : (
            <StoreRequired />
          )
        ) : current === 'catalog' ? (
          currentStore ? (
            <StoreCatalogPanel
              key={currentStore.id}
              token={token}
              staffAccountId={me.staff.id}
              storeId={currentStore.id}
              storeName={currentStore.name}
            />
          ) : (
            <StoreRequired />
          )
        ) : current === 'catalog-corrections' ? (
          currentStore ? (
            <CatalogCorrectionPanel
              key={currentStore.id}
              token={token}
              storeId={currentStore.id}
              storeName={currentStore.name}
              permissions={me.permissions}
              staffAccountId={me.staff.id}
            />
          ) : (
            <StoreRequired />
          )
        ) : current === 'inventory' ? (
          currentStore ? (
            <InventoryPanel token={token} storeId={currentStore.id} permissions={me.permissions} />
          ) : (
            <StoreRequired />
          )
        ) : current === 'rental' ? (
          currentStore ? (
            <RentalPanel token={token} storeId={currentStore.id} />
          ) : (
            <StoreRequired />
          )
        ) : current === 'orders' ? (
          currentStore ? (
            <FulfillmentPanel token={token} storeId={currentStore.id} />
          ) : (
            <StoreRequired />
          )
        ) : current === 'meiping' ? (
          currentStore ? (
            <MeipingReviewPanel
              key={currentStore.id}
              token={token}
              storeId={currentStore.id}
              permissions={me.permissions}
            />
          ) : (
            <StoreRequired />
          )
        ) : currentStore ? (
          <OperationsPanel
            token={token}
            storeId={currentStore.id}
            stores={stores}
            permissions={me.permissions}
          />
        ) : (
          <StoreRequired />
        )}
      </main>
    </div>
  );
}

function StoreRequired() {
  return (
    <section className="panel">
      <span className="tag">Store context required</span>
      <h2>没有可用门店</h2>
      <p>当前账号没有加载到可访问门店，因此不会发起库存、租借或履约操作。</p>
    </section>
  );
}

function App() {
  const [token, setToken] = useState(() => sessionStorage.getItem(tokenKey));
  const [me, setMe] = useState<StaffMeResponse | null>(null);
  const [checking, setChecking] = useState(Boolean(token));
  const [authError, setAuthError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);
  useEffect(
    () =>
      installSessionExpiryInterceptor({
        storage: sessionStorage,
        onExpired: () => {
          sessionStorage.removeItem(selectedStoreKey);
          setToken(null);
          setMe(null);
          setAuthError(false);
        },
      }),
    [],
  );
  useEffect(() => {
    if (!token) {
      setChecking(false);
      setMe(null);
      setAuthError(false);
      return;
    }
    let cancelled = false;
    setChecking(true);
    setAuthError(false);
    void getStaffMe(token)
      .then((result) => {
        if (cancelled || sessionStorage.getItem(tokenKey) !== token) return;
        if (!result) {
          sessionStorage.removeItem(tokenKey);
          sessionStorage.removeItem(selectedStoreKey);
          setToken(null);
          setMe(null);
        } else {
          setMe(result);
        }
      })
      .catch(() => {
        if (cancelled || sessionStorage.getItem(tokenKey) !== token) return;
        setMe(null);
        setAuthError(true);
      })
      .finally(() => {
        if (!cancelled && sessionStorage.getItem(tokenKey) === token) setChecking(false);
      });
    return () => {
      cancelled = true;
    };
  }, [token, retryKey]);
  const logout = () => {
    sessionStorage.removeItem(tokenKey);
    sessionStorage.removeItem(selectedStoreKey);
    setToken(null);
    setMe(null);
  };
  if (checking) return <main className="center">正在验证 Staff Session…</main>;
  if (token && !me && authError)
    return (
      <main className="login-page">
        <section className="login-card">
          <h1>暂时无法进入门店工作台</h1>
          <p>无法确认登录状态，请检查网络后重试。</p>
          <div className="button-row">
            <button onClick={() => setRetryKey((value) => value + 1)}>重试</button>
            <button onClick={logout}>退出登录</button>
          </div>
        </section>
      </main>
    );
  if (!token || !me) return <Login onSignedIn={setToken} />;
  return <Shell me={me} token={token} onLogout={logout} />;
}

const root = document.querySelector<HTMLDivElement>('#root');
if (!root) throw new Error('Root element is missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
