import { useTranslation } from './language';
import { useEffect, useState, type FormEvent } from 'react';
import {
  createStaffAccount,
  createStaffRole,
  loadStaffAccount,
  loadStaffAccounts,
  loadStaffPermissions,
  loadStaffRoles,
  replaceStaffDataScopes,
  replaceStaffRoles,
  resetStaffPassword,
  setStaffEnabled,
  updateStaffRole,
} from './staff-admin-api';
import { loadHqStores } from './hq-operations-api';

type StaffList = Awaited<ReturnType<typeof loadStaffAccounts>>;
type StaffDetail = Awaited<ReturnType<typeof loadStaffAccount>>;
type RoleList = Awaited<ReturnType<typeof loadStaffRoles>>;
type PermissionList = Awaited<ReturnType<typeof loadStaffPermissions>>;
type StaffScope = StaffDetail['dataScopes'][number];

export function StaffAdminManager({
  token,
  currentStaffId,
  canManage,
}: {
  token: string;
  currentStaffId: string;
  canManage: boolean;
}) {
  const t = useTranslation();
  const [staff, setStaff] = useState<StaffList['items']>([]);
  const [roles, setRoles] = useState<RoleList['items']>([]);
  const [permissions, setPermissions] = useState<PermissionList['items']>([]);
  const [detail, setDetail] = useState<StaffDetail | null>(null);
  const [status, setStatus] = useState('');
  const [scopeStatus, setScopeStatus] = useState('');
  const [editingRoleId, setEditingRoleId] = useState<string | null>(null);
  const [manageableStores, setManageableStores] = useState<Array<{ id: string; name: string }>>([]);

  const refresh = async (filters: { q?: string; enabled?: boolean } = {}) => {
    try {
      setStatus('正在加载员工与权限…');
      const [staffResult, roleResult, permissionResult] = await Promise.all([
        loadStaffAccounts(token, { ...filters, limit: 100 }),
        loadStaffRoles(token),
        loadStaffPermissions(token),
      ]);
      setStaff(staffResult.items);
      setRoles(roleResult.items);
      setPermissions(permissionResult.items);
      setStatus(
        `已加载 ${staffResult.items.length} 个员工账号、${roleResult.items.length} 个角色、${permissionResult.items.length} 个权限`,
      );
    } catch (error) {
      setStatus(error instanceof Error ? `加载失败：${error.message}` : '加载失败');
    }
  };

  useEffect(() => {
    void refresh();
  }, [token]);

  useEffect(() => {
    if (!canManage) return;
    let active = true;
    void loadHqStores(token)
      .then((result) => {
        if (active) {
          setManageableStores(result.stores.map((store) => ({ id: store.id, name: store.name })));
        }
      })
      .catch(() => {
        if (active) setScopeStatus('无法加载门店列表，请刷新后重试。');
      });
    return () => {
      active = false;
    };
  }, [token, canManage]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const q = text(data, 'q');
    const enabled = text(data, 'enabled');
    await refresh({
      q: q || undefined,
      enabled: enabled === '' ? undefined : enabled === 'true',
    });
  }

  async function open(id: string) {
    try {
      setScopeStatus('');
      setDetail(await loadStaffAccount(token, id));
    } catch (error) {
      setStatus(error instanceof Error ? `详情加载失败：${error.message}` : '详情加载失败');
    }
  }

  async function createAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const loginIdentifier = text(data, 'loginIdentifier');
    const password = text(data, 'password');
    if (!loginIdentifier || !password) return;
    try {
      setStatus('正在创建员工账号…');
      const created = await createStaffAccount(token, {
        loginIdentifier,
        password,
        enabled: data.get('enabled') === 'on',
      });
      form.reset();
      await refresh();
      setDetail(created);
      setStatus(`${created.loginIdentifier} 已创建，请继续分配角色与授权范围。`);
    } catch (error) {
      setStatus(error instanceof Error ? `创建失败：${error.message}` : '创建失败');
    }
  }

  async function toggleEnabled() {
    if (!detail) return;
    if (
      !window.confirm(
        detail.enabled
          ? `确定停用 ${detail.loginIdentifier}？`
          : `确定启用 ${detail.loginIdentifier}？`,
      )
    )
      return;
    try {
      setStatus('正在更新账号状态…');
      const updated = await setStaffEnabled(token, detail.id, !detail.enabled);
      setDetail(updated);
      await refresh();
      setStatus(`账号已${updated.enabled ? '启用' : '停用'}。`);
    } catch (error) {
      setStatus(error instanceof Error ? `状态更新失败：${error.message}` : '状态更新失败');
    }
  }

  async function resetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const form = event.currentTarget;
    const password = text(new FormData(form), 'password');
    if (!password) return;
    try {
      setStatus('正在重置密码…');
      await resetStaffPassword(token, detail.id, password);
      form.reset();
      setStatus('密码已重置；密码明文不会返回或写入日志。');
    } catch (error) {
      setStatus(error instanceof Error ? `密码重置失败：${error.message}` : '密码重置失败');
    }
  }

  async function saveRoles(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    const roleIds = new FormData(event.currentTarget)
      .getAll('roleId')
      .filter((value): value is string => typeof value === 'string');
    try {
      setStatus('正在更新角色…');
      const updated = await replaceStaffRoles(token, detail.id, {
        roleIds,
        expectedUpdatedAt: detail.updatedAt,
      });
      setDetail(updated);
      await refresh();
      setStatus('角色已更新。');
    } catch (error) {
      setStatus(error instanceof Error ? `Role 更新失败：${error.message}` : 'Role 更新失败');
    }
  }

  async function saveScopes(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!detail) return;
    try {
      const form = new FormData(event.currentTarget);
      const scopeMode = text(form, 'scopeMode');
      const dataScopes: StaffScope[] =
        scopeMode === 'GLOBAL'
          ? [{ type: 'GLOBAL', id: null }]
          : scopeMode === 'STORE'
            ? form
                .getAll('storeId')
                .filter((id): id is string => typeof id === 'string')
                .map((id) => ({ type: 'STORE', id }))
            : parseScopes(text(form, 'dataScopes'));
      if (scopeMode === 'STORE' && !dataScopes.length) {
        throw new Error('请至少选择一家门店');
      }
      setScopeStatus('正在更新授权范围…');
      const updated = await replaceStaffDataScopes(token, detail.id, {
        dataScopes,
        expectedUpdatedAt: detail.updatedAt,
      });
      setDetail(updated);
      await refresh();
      setScopeStatus('授权范围已更新，新的门店范围将在该账号下次登录时生效。');
      setStatus('授权范围已更新。');
    } catch (error) {
      const message = error instanceof Error ? error.message : '请求失败';
      setScopeStatus(`授权范围更新失败：${message}`);
      setStatus('授权范围更新失败，请检查员工详情中的提示。');
    }
  }

  async function createRole(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    try {
      setStatus('正在创建角色…');
      const created = await createStaffRole(token, {
        key: text(data, 'key'),
        displayName: text(data, 'displayName'),
        description: nullableText(data, 'description'),
        permissionIds: selectedIds(data, 'permissionId'),
      });
      form.reset();
      await refresh();
      setEditingRoleId(created.id);
      setStatus(`角色 ${created.displayName} 已创建。`);
    } catch (error) {
      setStatus(error instanceof Error ? `角色创建失败：${error.message}` : '角色创建失败');
    }
  }

  async function saveRole(event: FormEvent<HTMLFormElement>, roleId: string) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    try {
      setStatus('正在更新角色权限…');
      const updated = await updateStaffRole(token, roleId, {
        displayName: text(data, 'displayName'),
        description: nullableText(data, 'description'),
        permissionIds: selectedIds(data, 'permissionId'),
        expectedUpdatedAt: text(data, 'expectedUpdatedAt'),
      });
      await refresh();
      setEditingRoleId(updated.id);
      setStatus(`角色 ${updated.displayName} 已更新。`);
    } catch (error) {
      setStatus(error instanceof Error ? `角色更新失败：${error.message}` : '角色更新失败');
    }
  }

  const permissionDirectory = permissions.map((p) => p.displayName || p.key);
  const permissionText = permissionDirectory.join(' · ') || t('暂无');
  const staffTitle = detail ? `${t('员工详情 ·')} ${detail.loginIdentifier}` : '';
  const scopeHelp = t('门店岗位只能勾选获授权门店；服务端会拒绝总部权限与门店范围混用。');
  const createHelp = t('新账号创建后，需要分配角色与授权范围才能使用相应功能。');

  return (
    <>
      <section className="panel">
        <span className="badge">{t('员工管理')}</span>
        <h2>{t('员工与权限')}</h2>
        <p>{t('管理员工账号、角色与授权范围。当前账号无法修改自身的关键权限。')}</p>
        <form className="ops-form compact-form" onSubmit={(event) => void submit(event)}>
          <input name="q" maxLength={120} placeholder={t('登录账号搜索')} />
          <select name="enabled" defaultValue="">
            <option value="">{t('全部状态')}</option>
            <option value="true">{t('启用')}</option>
            <option value="false">{t('停用')}</option>
          </select>
          <button>{t('筛选')}</button>
        </form>
        <p>{t(status)}</p>
      </section>

      {canManage && (
        <section className="panel">
          <h3>{t('创建员工账号')}</h3>
          <form className="ops-form" onSubmit={(event) => void createAccount(event)}>
            <label>
              {t('登录账号')}
              <input name="loginIdentifier" required minLength={3} maxLength={120} />
            </label>
            <label>
              {t('初始密码')}
              <input name="password" type="password" required minLength={12} maxLength={128} />
            </label>
            <label>
              <input name="enabled" type="checkbox" defaultChecked /> {t('创建后立即启用')}
            </label>
            <button>{t('创建员工账号')}</button>
          </form>
          <p className="muted">{createHelp}</p>
        </section>
      )}

      <section className="panel">
        <h3>{t('员工账号')}</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{t('登录账号')}</th>
                <th>{t('状态')}</th>
                <th>{t('角色')}</th>
                <th>{t('授权范围')}</th>
                <th>{t('操作')}</th>
              </tr>
            </thead>
            <tbody>
              {staff.map((account) => (
                <tr key={account.id}>
                  <td>
                    <strong>{account.loginIdentifier}</strong>
                  </td>
                  <td>{account.enabled ? t('启用') : t('停用')}</td>
                  <td>{account.roles.map((role) => role.key).join(' · ') || t('无')}</td>
                  <td>{formatScopes(account.dataScopes, t)}</td>
                  <td>
                    <button onClick={() => void open(account.id)}>{t('查看详情')}</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {!staff.length && <p>{t('当前筛选条件下没有员工账号。')}</p>}
      </section>

      {detail && (
        <section className="panel">
          <h3>{staffTitle}</h3>
          <div className="context">
            <details>
              <summary>{t('账号编号')}</summary>
              <code>{detail.id}</code>
            </details>
            <p>{`${t('状态：')} ${detail.enabled ? t('启用') : t('停用')}`}</p>
            <p>
              {t('角色：')}
              {detail.roles.map((role) => role.key).join(' · ') || t('无')}
            </p>
            <p>{`${t('授权范围：')} ${formatScopes(detail.dataScopes, t)}`}</p>
            <details>
              <summary>{t('查看授权对象编号')}</summary>
              <code>{scopeLines(detail.dataScopes) || t('无')}</code>
            </details>
            <p>
              {t('最近登录：')}
              {detail.lastLoginAt ? new Date(detail.lastLoginAt).toLocaleString() : t('无')}
            </p>
          </div>

          {canManage && (
            <>
              <div className="compact-row">
                <button
                  disabled={detail.id === currentStaffId && detail.enabled}
                  onClick={() => void toggleEnabled()}
                >
                  {detail.enabled ? t('停用账号') : t('启用账号')}
                </button>
                {detail.id === currentStaffId && (
                  <small>{t('当前登录账号禁止自我停用 / 自改 Role / 自改 Scope。')}</small>
                )}
              </div>

              <form className="ops-form" onSubmit={(event) => void resetPassword(event)}>
                <label>
                  {t('新密码')}
                  <input name="password" type="password" required minLength={12} maxLength={128} />
                </label>
                <button>{t('重置密码')}</button>
              </form>

              <form
                key={`${detail.id}:${detail.updatedAt}:roles`}
                className="ops-form"
                onSubmit={(event) => void saveRoles(event)}
              >
                <strong>{t('角色')}</strong>
                {roles.map((role) => (
                  <label key={role.id}>
                    <input
                      type="checkbox"
                      name="roleId"
                      value={role.id}
                      defaultChecked={detail.roles.some((assigned) => assigned.id === role.id)}
                      disabled={detail.id === currentStaffId}
                    />
                    {role.displayName} ({role.key})
                  </label>
                ))}
                <button disabled={detail.id === currentStaffId}>{t('更新角色')}</button>
              </form>

              <form
                key={`${detail.id}:${detail.updatedAt}:scopes`}
                className="ops-form"
                onSubmit={(event) => void saveScopes(event)}
              >
                <fieldset>
                  <legend>{t('授权范围类型')}</legend>
                  <label>
                    <input
                      type="radio"
                      name="scopeMode"
                      value="GLOBAL"
                      defaultChecked={detail.dataScopes.some((scope) => scope.type === 'GLOBAL')}
                      disabled={detail.id === currentStaffId}
                    />
                    {t('总部全局范围（仅用于总部岗位）')}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="scopeMode"
                      value="STORE"
                      defaultChecked={
                        detail.dataScopes.length === 0 ||
                        detail.dataScopes.every((scope) => scope.type === 'STORE')
                      }
                      disabled={detail.id === currentStaffId}
                    />
                    {t('指定门店范围')}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="scopeMode"
                      value="ADVANCED"
                      defaultChecked={detail.dataScopes.some(
                        (scope) => scope.type === 'REGION' || scope.type === 'FRANCHISEE',
                      )}
                      disabled={detail.id === currentStaffId}
                    />
                    {t('区域 / 加盟商高级范围')}
                  </label>
                </fieldset>
                <fieldset>
                  <legend>{t('指定门店')}</legend>
                  <p className="muted">{scopeHelp}</p>
                  {manageableStores.map((store) => (
                    <label key={store.id}>
                      <input
                        type="checkbox"
                        name="storeId"
                        value={store.id}
                        defaultChecked={detail.dataScopes.some(
                          (scope) => scope.type === 'STORE' && scope.id === store.id,
                        )}
                        disabled={detail.id === currentStaffId}
                      />
                      {store.name}
                    </label>
                  ))}
                  {!manageableStores.length && <p>{t('暂无可选择的门店，请刷新后重试。')}</p>}
                </fieldset>
                <label>
                  {t('区域 / 加盟商高级范围（每行一个）')}
                  <textarea
                    name="dataScopes"
                    defaultValue={scopeLines(
                      detail.dataScopes.filter((scope) => scope.type !== 'GLOBAL'),
                    )}
                    disabled={detail.id === currentStaffId}
                    placeholder={'REGION:00000000-0000-4000-8000-000000000000'}
                  />
                  <small>{t('仅在选择高级范围时读取；不得填写 GLOBAL 或 STORE。')}</small>
                </label>
                {scopeStatus && <p role="status">{t(scopeStatus)}</p>}
                <button disabled={detail.id === currentStaffId}>{t('保存授权范围')}</button>
              </form>
            </>
          )}
        </section>
      )}

      <section className="panel">
        <h3>{t('角色与权限')}</h3>
        {canManage && (
          <form className="ops-form" onSubmit={(event) => void createRole(event)}>
            <h4>{t('创建角色')}</h4>
            <label>
              {t('角色标识')}
              <input
                name="key"
                required
                minLength={2}
                maxLength={80}
                pattern="[A-Za-z0-9][A-Za-z0-9._-]*"
              />
            </label>
            <label>
              {t('显示名称')}
              <input name="displayName" required maxLength={120} />
            </label>
            <label>
              {t('说明')}
              <textarea name="description" maxLength={500} />
            </label>
            <PermissionPicker permissions={permissions} selected={new Set()} />
            <button>{t('创建角色')}</button>
          </form>
        )}
        <div className="module-grid">
          {roles.map((role) => (
            <div className="empty-state" key={role.id}>
              <strong>{role.displayName}</strong>
              <details>
                <summary>{t('角色标识')}</summary>
                <code>{role.key}</code>
              </details>
              <small>
                {role.permissions
                  .map((permission) => permission.displayName || permission.key)
                  .join(' · ') || t('无权限')}
              </small>
              {canManage && (
                <button
                  disabled={staff
                    .find((account) => account.id === currentStaffId)
                    ?.roles.some((assigned) => assigned.id === role.id)}
                  onClick={() => setEditingRoleId(editingRoleId === role.id ? null : role.id)}
                >
                  {editingRoleId === role.id ? t('取消编辑') : t('编辑角色')}
                </button>
              )}
              {editingRoleId === role.id && (
                <form className="ops-form" onSubmit={(event) => void saveRole(event, role.id)}>
                  <input type="hidden" name="expectedUpdatedAt" value={role.updatedAt} />
                  <label>
                    {t('显示名称')}
                    <input
                      name="displayName"
                      required
                      maxLength={120}
                      defaultValue={role.displayName}
                    />
                  </label>
                  <label>
                    {t('说明')}
                    <textarea
                      name="description"
                      maxLength={500}
                      defaultValue={role.description ?? ''}
                    />
                  </label>
                  <PermissionPicker
                    permissions={permissions}
                    selected={new Set(role.permissions.map((permission) => permission.id))}
                  />
                  <button>{t('保存角色与权限')}</button>
                </form>
              )}
            </div>
          ))}
        </div>
        <p>
          {t('权限目录：')}
          {permissionText}
        </p>
      </section>
    </>
  );
}

function text(data: FormData, field: string) {
  const value = data.get(field);
  return typeof value === 'string' ? value.trim() : '';
}

function nullableText(data: FormData, field: string) {
  return text(data, field) || null;
}

function selectedIds(data: FormData, field: string) {
  return data.getAll(field).filter((value): value is string => typeof value === 'string');
}

function PermissionPicker({
  permissions,
  selected,
}: {
  permissions: PermissionList['items'];
  selected: Set<string>;
}) {
  const t = useTranslation();
  return (
    <fieldset>
      <legend>{t('权限选择')}</legend>
      {permissions.map((permission) => (
        <label key={permission.id}>
          <input
            type="checkbox"
            name="permissionId"
            value={permission.id}
            defaultChecked={selected.has(permission.id)}
          />
          {permission.displayName || permission.key} ({permission.key})
        </label>
      ))}
    </fieldset>
  );
}

function formatScopes(scopes: StaffDetail['dataScopes'], t: (value: string) => string) {
  const names = {
    GLOBAL: t('全部数据'),
    REGION: t('指定区域'),
    FRANCHISEE: t('指定加盟商'),
    STORE: t('指定门店'),
  };
  return scopes.map((scope) => names[scope.type]).join(' · ') || t('无');
}

function scopeLines(scopes: StaffDetail['dataScopes']) {
  return scopes.map((scope) => `${scope.type}${scope.id ? `:${scope.id}` : ''}`).join('\n');
}

function parseScopes(raw: string): StaffScope[] {
  if (!raw.trim()) return [];
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      if (line === 'GLOBAL') return { type: 'GLOBAL', id: null };
      const separator = line.indexOf(':');
      if (separator <= 0) throw new Error(`无效 Scope：${line}`);
      const type = line.slice(0, separator);
      const id = line.slice(separator + 1);
      if (!['REGION', 'FRANCHISEE'].includes(type) || !id) {
        throw new Error(`无效 Scope：${line}`);
      }
      return { type: type as 'REGION' | 'FRANCHISEE', id };
    });
}
