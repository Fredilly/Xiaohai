import { LanguageSelector, useTranslation } from './language';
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
  const t = useTranslation();
  const [status, setStatus] = useState('请使用门店员工账号登录');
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
      setStatus('登录失败，请检查账号和密码，或稍后重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className="login-page">
      <section className="login-card">
        <LanguageSelector />
        <span className="eyebrow">PANGZHU STORE</span>
        <h1>{t("胖竹门店工作台")}</h1>
        <p>{t("登录后即可查看和管理您负责的门店。")}</p>
        <form onSubmit={(event) => void submit(event)}>
          <label>
            {t("登录账号")}
            <input name="loginIdentifier" autoComplete="username" required minLength={3} />
          </label>
          <label>
            {t("密码")}
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={8}
            />
          </label>
          <button disabled={busy}>{busy ? t("登录中…") : t("进入工作台")}</button>
        </form>
        <p role="status">{t(status)}</p>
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
  const t = useTranslation();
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
        setStoreStatus(
          error instanceof Error && ['STAFF_FORBIDDEN', 'HTTP_403'].includes(error.message)
            ? t("当前账号无门店访问权限，请退出并使用门店员工账号登录。")
            : t("暂时无法加载门店，请刷新页面重试。"),
        );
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
          <strong>{t("胖竹书店")}</strong>
          <span>{t("门店工作台")}</span>
        </div>
        <nav aria-label={t("门店模块")}>
          {visibleModules.map((item) => (
            <button
              key={item.key}
              className={item.key === current ? 'active' : ''}
              aria-current={item.key === current ? 'page' : undefined}
              onClick={() => {
                window.location.hash = `#/${item.key}`;
              }}
            >
              {t(item.label)}
            </button>
          ))}
        </nav>
      </aside>
      <main className="workspace">
        <header>
          <div>
            <span className="eyebrow">{t("胖竹书店")}</span>
            <h1>{t(module.label)}</h1>
          </div>
          <div className="workspace-actions">
            <label className="store-picker">
              {t("当前门店")}
              <select
                value={storeId}
                disabled={!stores.length}
                onChange={(event) => chooseStore(event.target.value)}
              >
                {!stores.length && <option value="">{t("无可用门店")}</option>}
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
              <LanguageSelector />
              <span>{me.staff.loginIdentifier}</span>
              <button onClick={onLogout}>{t("退出")}</button>
            </div>
          </div>
        </header>
        {storeStatus && (
          <p className="store-status" role="status">
            {t(storeStatus)}
          </p>
        )}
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
  const t = useTranslation();
  return (
    <section className="panel">
      <span className="tag">{t("门店权限")}</span>
      <h2>{t("没有可用门店")}</h2>
      <p>{t("请使用已分配门店的员工账号登录，或联系管理员。")}</p>
    </section>
  );
}

function App() {
  const t = useTranslation();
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
  if (checking) return <main className="center">{t("正在确认登录状态…")}</main>;
  if (token && !me && authError)
    return (
      <main className="login-page">
        <section className="login-card">
          <h1>{t("暂时无法进入门店工作台")}</h1>
          <p>{t("无法确认登录状态，请检查网络后重试。")}</p>
          <div className="button-row">
            <button onClick={() => setRetryKey((value) => value + 1)}>{t("重试")}</button>
            <button onClick={logout}>{t("退出登录")}</button>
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
