import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  adminProductCreateInputSchema,
  adminProductUpdateInputSchema,
  type AdminProductInput,
  type AdminProductCreateInput,
  type AdminProductUpdateInput,
  type StoreCatalogEditRequest,
  type StoreCatalogItem,
} from '@xiaohai/contracts/commerce';
import type { StaffStore } from '@xiaohai/contracts/stores';
import { displayStatus, money } from './display';
import {
  CatalogApiError,
  createAdminProduct,
  getAdminProduct,
  lookupBook as lookupBookData,
  listAdminProducts,
  updateAdminProduct,
  previewAdminProductUpdate,
  listHqStoreCatalog,
  previewHqStoreCatalogEdit,
  updateHqStoreCatalog,
} from './catalog-api';
import { loadHqStores } from './hq-operations-api';
import { isValidIsbn, normalizeIsbn } from '@xiaohai/contracts/commerce';
import { createBookLookupGate } from './book-lookup-gate';
import { HqProductImageUploader } from './merchant-image-uploader';
import { clearHqDraft, pendingHqDraft, reserveHqDraft } from './catalog-draft-retry';
type Product = Awaited<ReturnType<typeof listAdminProducts>>['products'][number];
export function parseYuanToMinor(value: string): number | null {
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/.test(value)) return null;
  const [yuan = '', fraction = ''] = value.split('.');
  const minor = BigInt(yuan) * 100n + BigInt((fraction + '00').slice(0, 2));
  return minor <= 2147483647n ? Number(minor) : null;
}
export function canSubmitHqStoreCatalogEdit(saving: boolean, stale: boolean): boolean {
  return !saving && !stale;
}
export function canSubmitHqProductEdit(saving: boolean): boolean {
  return !saving;
}

type HqCatalogEditorReadIdentity = {
  storeId: string;
  storeVersion: number;
  requestVersion: number;
};

export function isCurrentHqCatalogEditorRead(
  requested: HqCatalogEditorReadIdentity,
  current: HqCatalogEditorReadIdentity,
): boolean {
  return (
    requested.storeId === current.storeId &&
    requested.storeVersion === current.storeVersion &&
    requested.requestVersion === current.requestVersion
  );
}
export function isPreviewableProductImage(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      !parsed.username &&
      !parsed.password &&
      !parsed.search &&
      !parsed.hash &&
      !parsed.port &&
      /[a-z]/iu.test(parsed.hostname) &&
      parsed.hostname.includes('.') &&
      !parsed.hostname.endsWith('.invalid') &&
      !parsed.hostname.endsWith('.local')
    );
  } catch {
    return false;
  }
}
const blank: AdminProductInput = {
  name: '',
  description: null,
  coverUrl: null,
  mediaUrls: [],
  status: 'DRAFT',
  book: { title: '', author: '', isbn: null, publisher: null },
  sku: { code: '', name: '标准', priceMinor: 0, status: 'ACTIVE', availableForSale: false },
};
/** ISBN lookups and duplicate-create checks belong to the NEW-book flow only.
 * Existing-book editing must never re-fetch itself or block a legitimate update.
 */
export function bookLookupPolicy(editingExisting: boolean, existingBook: boolean) {
  return {
    canLookUp: !editingExisting,
    blockDuplicateCreate: !editingExisting && existingBook,
  };
}
export function applyCatalogDraftDefaults(input: AdminProductInput, editingExisting: boolean) {
  if (editingExisting) return input;
  return { ...input, status: 'DRAFT' as const, sku: { ...input.sku, availableForSale: false } };
}
/**
 * A legacy book may have author NULL. When the HQ editor did not change the
 * author, omit the field so the server keeps the real NULL. A changed author
 * (including an attempt to clear a real one) is kept for contract validation.
 */
export function omitUnchangedBookAuthor(
  book: AdminProductInput['book'],
  initialAuthor: string | null,
) {
  if (!book || (book.author ?? '') !== (initialAuthor ?? '')) return book;
  return { title: book.title, isbn: book.isbn, publisher: book.publisher };
}
export function CatalogManager({
  token,
  staffAccountId,
}: {
  token: string;
  staffAccountId: string;
}) {
  return (
    <CatalogSession
      key={`${staffAccountId}:${token}`}
      token={token}
      staffAccountId={staffAccountId}
    />
  );
}

function CatalogSession({ token, staffAccountId }: { token: string; staffAccountId: string }) {
  const [products, setProducts] = useState<Product[]>([]);
  const [state, setState] = useState('loading');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [searchNonce, setSearchNonce] = useState(0);
  const [offset, setOffset] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [photoProduct, setPhotoProduct] = useState<Product | null>(null);
  const [creating, setCreating] = useState(false);
  const listVersion = useRef(0);
  const productFormBusy = useRef(false);
  useEffect(() => {
    if (!creating && !editing && !photoProduct) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        if (!productFormBusy.current) {
          setCreating(false);
          setEditing(null);
        }
        if (photoProduct) setPhotoProduct(null);
      }
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [creating, editing, photoProduct]);

  async function load() {
    const version = ++listVersion.current;
    setState('loading');
    try {
      const page = await listAdminProducts(token, query, offset, 30);
      if (version !== listVersion.current) return;
      setProducts(page.products);
      setHasMore(page.hasMore);
      setState('ready');
    } catch (e) {
      if (version !== listVersion.current) return;
      setState(
        e instanceof CatalogApiError && e.status === 403
          ? 'forbidden'
          : e instanceof CatalogApiError && e.status === 401
            ? 'unauthorized'
            : 'error',
      );
    }
  }
  useEffect(() => {
    void load();
    return () => {
      listVersion.current++;
    };
  }, [token, offset, query, searchNonce]);
  if (state === 'forbidden') return <section className="panel">当前账号没有商品管理权限。</section>;
  if (state === 'unauthorized')
    return <section className="panel">登录状态已失效，请重新登录。</section>;
  return (
    <section className="panel catalog-workbench">
      <h2>图书与商品</h2>
      <div className="section-toolbar">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              setOffset(0);
              setQuery(q.trim());
              setSearchNonce((value) => value + 1);
            }
          }}
          placeholder="搜索商品名称、ISBN 或编码"
        />
        <button
          onClick={() => {
            setOffset(0);
            setQuery(q.trim());
            setSearchNonce((value) => value + 1);
          }}
        >
          搜索
        </button>
        <button onClick={() => setCreating(true)}>新增商品</button>
      </div>
      {state === 'loading' ? (
        <p>加载中…</p>
      ) : state === 'error' ? (
        <button onClick={() => void load()}>加载失败，重试</button>
      ) : products.length === 0 ? (
        <p>暂无商品</p>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>商品与图书</th>
                <th>SKU 编码</th>
                <th>SKU 参考价</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.skuId}>
                  <td className="product-cell">
                    {p.coverUrl ? (
                      <img src={p.coverUrl} alt="" />
                    ) : (
                      <span className="product-cover-empty">图书</span>
                    )}
                    <div>
                      <strong>{p.name}</strong>
                      <br />
                      <small>
                        {p.book?.title && p.book.title !== p.name ? `${p.book.title} · ` : ''}
                        {p.book?.author || '作者不详'}
                      </small>
                      <br />
                      <small>ISBN：{p.book?.isbn ?? '—'}</small>
                    </div>
                  </td>
                  <td>{p.sku.code}</td>
                  <td>{money(p.sku.priceMinor)}</td>
                  <td>
                    <div className="status-pair">
                      <span className="badge">展示：{displayStatus(p.status)}</span>
                      <span className={`badge${p.sku.availableForSale ? '' : ' badge-muted'}`}>
                        销售：{p.sku.availableForSale ? '可售' : '不可售'}
                      </span>
                    </div>
                  </td>
                  <td>
                    <button onClick={() => setEditing(p)}>编辑</button>
                    {(p.status === 'DRAFT' || p.status === 'ACTIVE') && (
                      <button onClick={() => setPhotoProduct(p)}>管理商品图片</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="pagination" aria-label="总部商品分页">
        <button
          disabled={offset === 0 || state === 'loading'}
          onClick={() => setOffset(Math.max(0, offset - 30))}
        >
          上一页
        </button>
        <span>第 {Math.floor(offset / 30) + 1} 页 · 每页 30 种商品（展示全部 SKU）</span>
        <button disabled={!hasMore || state === 'loading'} onClick={() => setOffset(offset + 30)}>
          下一页
        </button>
      </div>
      {(creating || editing) && (
        <div
          className="catalog-editor-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !productFormBusy.current) {
              setCreating(false);
              setEditing(null);
            }
          }}
        >
          <div
            className="catalog-editor-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={editing ? '总部编辑商品' : '总部新增商品'}
          >
            <button
              className="catalog-editor-close"
              type="button"
              aria-label="关闭总部商品表单"
              onClick={() => {
                if (!productFormBusy.current) {
                  setCreating(false);
                  setEditing(null);
                }
              }}
            >
              ×
            </button>
            <ProductForm
              key={editing?.skuId ?? 'new-product'}
              initial={editing ?? blank}
              token={token}
              staffAccountId={staffAccountId}
              onBusyChange={(busy) => {
                productFormBusy.current = busy;
              }}
              onOpenExisting={async (productId) => {
                const existing = await getAdminProduct(token, productId);
                setCreating(false);
                setEditing(existing);
              }}
              onCancel={() => {
                if (!productFormBusy.current) {
                  setCreating(false);
                  setEditing(null);
                }
              }}
              onReload={() => {
                setCreating(false);
                setEditing(null);
                void load();
              }}
              onSave={async (input, requestKey) => {
                if (editing) {
                  const updateInput = adminProductUpdateInputSchema.parse(input);
                  const preview = await previewAdminProductUpdate(token, editing.id, updateInput);
                  if (
                    !window.confirm(
                      `总部修改将影响 ${preview.impact.affectedStoreCount} 家门店。确认正式保存？`,
                    )
                  )
                    return;
                  await updateAdminProduct(token, editing.id, updateInput, preview.previewToken);
                } else {
                  await createAdminProduct(
                    token,
                    adminProductCreateInputSchema.parse(input),
                    requestKey,
                  );
                }
                setCreating(false);
                setEditing(null);
                await load();
              }}
            />
          </div>
        </div>
      )}
      {photoProduct && (
        <div className="catalog-editor-overlay" role="presentation">
          <div
            className="catalog-editor-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`总部管理商品图片：${photoProduct.name}`}
          >
            <HqProductImageUploader
              key={photoProduct.id}
              token={token}
              productId={photoProduct.id}
              productVersion={photoProduct.productVersion}
              onUploaded={() => {
                setPhotoProduct(null);
                void load();
              }}
              onCancel={() => setPhotoProduct(null)}
            />
          </div>
        </div>
      )}
      <details className="cross-store-section">
        <summary>门店商品资料（跨门店编辑）</summary>
        <HqStoreCatalogEditor token={token} />
      </details>
    </section>
  );
}

function HqStoreCatalogEditor({ token }: { token: string }) {
  return <HqStoreCatalogSession key={token} token={token} />;
}

function HqStoreCatalogSession({ token }: { token: string }) {
  const [stores, setStores] = useState<StaffStore[]>([]);
  const [storesState, setStoresState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [storesRetry, setStoresRetry] = useState(0);
  const [storeId, setStoreId] = useState('');
  const [items, setItems] = useState<StoreCatalogItem[]>([]);
  const [itemsState, setItemsState] = useState<'loading' | 'error' | 'ready'>('loading');
  const [editing, setEditing] = useState<StoreCatalogItem | null>(null);
  const [status, setStatus] = useState('加载总部可管理门店…');
  const [reloadNonce, setReloadNonce] = useState(0);
  const [editorBusy, setEditorBusy] = useState(false);
  const [activeEditorId, setActiveEditorId] = useState<number | null>(null);
  const storeReadVersion = useRef(0);
  const editorRequestVersion = useRef(0);
  const editorBusyRef = useRef(false);
  const activeEditorIdRef = useRef<number | null>(null);
  const selectedStore = useRef(storeId);
  selectedStore.current = storeId;

  function closeEditor() {
    if (editorBusyRef.current) return false;
    editorRequestVersion.current++;
    activeEditorIdRef.current = null;
    setActiveEditorId(null);
    setEditing(null);
    return true;
  }

  useEffect(() => {
    let active = true;
    setStoresState('loading');
    void loadHqStores(token)
      .then((result) => {
        if (!active) return;
        const activeStores = result.stores.filter((store) => store.operationalStatus === 'ACTIVE');
        setStores(activeStores);
        setStoreId((current) => {
          if (activeStores.some((store) => store.id === current)) return current;
          return activeStores[0]?.id ?? '';
        });
        setStoresState('ready');
        if (!activeStores.length) setStatus('当前没有可管理的营业门店。');
      })
      .catch(() => {
        if (active) {
          setStoresState('error');
          setStatus('无法读取总部门店范围');
        }
      });
    return () => {
      active = false;
    };
  }, [token, storesRetry]);

  useEffect(() => {
    if (!editing) return;
    function handleEscape(event: KeyboardEvent) {
      if (event.key === 'Escape') closeEditor();
    }
    window.addEventListener('keydown', handleEscape);
    return () => window.removeEventListener('keydown', handleEscape);
  }, [editing]);

  useEffect(() => {
    if (!storeId) return;
    const version = ++storeReadVersion.current;
    setItems([]);
    setItemsState('loading');
    setStatus('加载门店商品资料…');
    void listHqStoreCatalog(token, storeId)
      .then((result) => {
        if (version !== storeReadVersion.current || selectedStore.current !== storeId) return;
        setItems(result.items);
        setItemsState('ready');
        setStatus(
          result.hasMore ? '仅显示前 30 条，请使用门店端分页继续查看' : '已加载当前门店商品资料',
        );
      })
      .catch(() => {
        if (version !== storeReadVersion.current || selectedStore.current !== storeId) return;
        setItems([]);
        setItemsState('error');
        setStatus('无法读取门店商品资料');
      });
    return () => {
      storeReadVersion.current++;
    };
  }, [token, storeId, reloadNonce]);

  async function openLatest(item: StoreCatalogItem) {
    const openingStore = storeId;
    const version = storeReadVersion.current;
    const editorRequest = ++editorRequestVersion.current;
    const isCurrent = () =>
      isCurrentHqCatalogEditorRead(
        { storeId: openingStore, storeVersion: version, requestVersion: editorRequest },
        {
          storeId: selectedStore.current,
          storeVersion: storeReadVersion.current,
          requestVersion: editorRequestVersion.current,
        },
      );
    setStatus('正在读取商品最新版本…');
    try {
      const result = await listHqStoreCatalog(token, openingStore);
      if (!isCurrent()) return;
      const current = result.items.find((candidate) => candidate.skuId === item.skuId);
      if (!current) {
        setStatus('商品已不在当前门店列表中，请重新加载。');
        return;
      }
      setItems(result.items);
      activeEditorIdRef.current = editorRequest;
      setActiveEditorId(editorRequest);
      setEditing(current);
      setStatus('已读取商品最新版本，可开始编辑。');
    } catch (error) {
      if (!isCurrent()) return;
      setStatus(error instanceof Error ? error.message : '读取最新资料失败');
    }
  }

  return (
    <section className="panel">
      <h2>总部跨门店商品资料</h2>
      <p className="muted">
        总部可编辑共享商品资料及指定门店的独立售价、货架、备注和陈列信息。保存共享字段前会显示影响范围。
      </p>
      <label>
        管理门店
        <select
          value={storeId}
          disabled={editorBusy || storesState !== 'ready' || !stores.length}
          onChange={(event) => {
            if (editorBusyRef.current) return;
            storeReadVersion.current++;
            selectedStore.current = event.target.value;
            setStoreId(event.target.value);
            closeEditor();
            setItems([]);
          }}
        >
          {stores.map((store) => (
            <option key={store.id} value={store.id}>
              {store.name}
            </option>
          ))}
        </select>
      </label>
      {status && <p role="status">{status}</p>}
      {storesState === 'loading' ? (
        <p>正在加载总部门店范围…</p>
      ) : storesState === 'error' ? (
        <div role="alert" className="form-error">
          无法读取总部门店范围。
          <button type="button" onClick={() => setStoresRetry((value) => value + 1)}>
            重试
          </button>
        </div>
      ) : !storeId ? (
        <p>请选择营业门店。</p>
      ) : itemsState === 'loading' ? (
        <p>正在加载门店商品资料…</p>
      ) : itemsState === 'error' ? (
        <div role="alert" className="form-error">
          无法读取门店商品资料，未显示空数据。
          <button type="button" onClick={() => setReloadNonce((value) => value + 1)}>
            重试
          </button>
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>商品</th>
                <th>ISBN / SKU</th>
                <th>本店售价</th>
                <th>本店备注</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {items.map((item) => (
                <tr key={item.skuId}>
                  <td>{item.bookTitle ?? item.productName}</td>
                  <td>
                    {item.isbn ?? '—'} / {item.skuCode}
                  </td>
                  <td>¥{(item.priceMinor / 100).toFixed(2)}</td>
                  <td>{item.storeNote ?? '—'}</td>
                  <td>
                    <button type="button" onClick={() => void openLatest(item)}>
                      编辑
                    </button>
                  </td>
                </tr>
              ))}
              {!items.length && (
                <tr>
                  <td colSpan={5}>当前门店暂无库存关联商品</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {editing && (
        <div
          className="catalog-editor-overlay"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) closeEditor();
          }}
        >
          <div
            className="catalog-editor-dialog"
            role="dialog"
            aria-modal="true"
            aria-label={`总部编辑商品：${editing.bookTitle ?? editing.productName}`}
          >
            <button
              className="catalog-editor-close"
              type="button"
              aria-label="关闭总部商品编辑"
              disabled={editorBusy}
              onClick={closeEditor}
            >
              ×
            </button>
            <HqStoreCatalogForm
              key={`${storeId}:${editing.skuId}:${activeEditorId ?? 'none'}`}
              token={token}
              storeId={storeId}
              item={editing}
              onBusyChange={(busy) => {
                if (activeEditorIdRef.current !== activeEditorId) return;
                editorBusyRef.current = busy;
                setEditorBusy(busy);
              }}
              onCancel={closeEditor}
              onReload={() => {
                closeEditor();
                setReloadNonce((value) => value + 1);
              }}
              onSaved={() => {
                // A completion from an older editor must never dismiss a newer
                // store/SKU editor opened after it.
                if (
                  activeEditorIdRef.current !== activeEditorId ||
                  selectedStore.current !== storeId
                )
                  return;
                editorBusyRef.current = false;
                setEditorBusy(false);
                editorRequestVersion.current++;
                activeEditorIdRef.current = null;
                setActiveEditorId(null);
                setEditing(null);
                setReloadNonce((value) => value + 1);
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}

function HqStoreCatalogForm({
  token,
  storeId,
  item,
  onCancel,
  onReload,
  onSaved,
  onBusyChange,
}: {
  token: string;
  storeId: string;
  item: StoreCatalogItem;
  onCancel: () => void;
  onReload: () => void;
  onSaved: () => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const [draft, setDraft] = useState<StoreCatalogEditRequest>({
    expectedProductVersion: item.productVersion,
    expectedBookVersion: item.bookTitle ? item.bookVersion : undefined,
    expectedEditionVersion: item.bookTitle ? item.editionVersion : undefined,
    expectedSkuVersion: item.skuVersion,
    expectedLocalVersion: item.localVersion,
    productName: item.productName,
    bookTitle: item.bookTitle ?? undefined,
    author: item.author ?? undefined,
    publisher: item.publisher,
    isbn: item.isbn,
    priceMinor: item.priceMinor,
    shelfLocation: item.shelfLocation,
    storeNote: item.storeNote,
    displayInfo: item.displayInfo,
  });
  const [status, setStatus] = useState('请核对原值和新值');
  const [stale, setStale] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const setText = (key: keyof StoreCatalogEditRequest, value: string) =>
    setDraft((current) => ({ ...current, [key]: value || null }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!canSubmitHqStoreCatalogEdit(savingRef.current, stale)) return;
    // A ref closes the same-tick double-submit gap before React rerenders.
    savingRef.current = true;
    setSaving(true);
    onBusyChange(true);
    try {
      const impact = await previewHqStoreCatalogEdit(token, storeId, item.skuId, draft);
      if (
        impact.impact.sharedFields.length &&
        !window.confirm(`共享资料将影响 ${impact.impact.affectedStoreCount} 家门店，确认保存？`)
      )
        return;
      if (impact.impact.sharedFields.length && !impact.previewToken) {
        throw new Error('总部共享资料修改缺少服务端预览凭证');
      }
      await updateHqStoreCatalog(token, storeId, item.skuId, draft, impact.previewToken);
      onSaved();
    } catch (error) {
      if (error instanceof CatalogApiError && error.status === 409) {
        setStale(true);
        setStatus('保存冲突：商品资料已被其他账号修改，请重新加载最新版本后再编辑。');
      } else {
        setStatus(error instanceof Error ? error.message : '保存失败，请检查网络及权限。');
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
      onBusyChange(false);
    }
  }

  return (
    <form className="cms-form" onSubmit={(event) => void save(event)}>
      <h3>总部编辑：{item.bookTitle ?? item.productName}</h3>
      <label>
        商品名称
        <input
          value={draft.productName ?? ''}
          disabled={saving}
          onChange={(event) => setText('productName', event.target.value)}
        />
      </label>
      {item.bookTitle && (
        <>
          <label>
            书名
            <input
              value={draft.bookTitle ?? ''}
              disabled={saving}
              onChange={(event) => setText('bookTitle', event.target.value)}
            />
          </label>
          <label>
            作者
            <input
              value={draft.author ?? ''}
              disabled={saving}
              onChange={(event) => setText('author', event.target.value)}
            />
          </label>
          <label>
            出版社
            <input
              value={draft.publisher ?? ''}
              disabled={saving}
              onChange={(event) => setText('publisher', event.target.value)}
            />
          </label>
          <label>
            ISBN
            <input
              value={draft.isbn ?? ''}
              disabled={saving}
              onChange={(event) => setText('isbn', event.target.value)}
            />
          </label>
        </>
      )}
      <label>
        本店售价（分）
        <input
          type="number"
          min="0"
          max="2147483647"
          value={draft.priceMinor ?? item.priceMinor}
          disabled={saving}
          onChange={(event) =>
            setDraft((current) => ({ ...current, priceMinor: Number(event.target.value) }))
          }
        />
      </label>
      <label>
        本店货架位置
        <input
          value={draft.shelfLocation ?? ''}
          disabled={saving}
          onChange={(event) => setText('shelfLocation', event.target.value)}
        />
      </label>
      <label>
        本店备注
        <textarea
          value={draft.storeNote ?? ''}
          disabled={saving}
          onChange={(event) => setText('storeNote', event.target.value)}
        />
      </label>
      <p role="status">{status}</p>
      {stale && (
        <button type="button" onClick={onReload} disabled={saving}>
          放弃本次编辑，重新加载最新资料
        </button>
      )}
      <button type="submit" disabled={!canSubmitHqStoreCatalogEdit(saving, stale)}>
        {saving ? '核对并保存中…' : '保存正式资料'}
      </button>{' '}
      <button type="button" onClick={onCancel} disabled={saving}>
        取消
      </button>
    </form>
  );
}
function ProductForm({
  initial,
  token,
  staffAccountId,
  onBusyChange,
  onOpenExisting,
  onCancel,
  onReload,
  onSave,
}: {
  initial: Product | AdminProductInput;
  token: string;
  staffAccountId: string;
  onBusyChange?: (busy: boolean) => void;
  onOpenExisting: (productId: string) => Promise<void>;
  onCancel: () => void;
  onReload: () => void;
  onSave: (
    input: AdminProductCreateInput | AdminProductUpdateInput,
    requestKey: string,
  ) => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [hasPendingDraft, setHasPendingDraft] = useState(false);
  const editingExisting = 'productVersion' in initial;
  // Legacy migrated books can carry a real NULL author. Keep it as null so an
  // unrelated edit omits the field instead of converting it to an empty string.
  const initialBookAuthor: string | null = initial.book ? initial.book.author : null;
  const legacyNullAuthor = editingExisting && initialBookAuthor === null;
  const [v, setV] = useState<AdminProductInput>({
    name: initial.name,
    description: initial.description,
    coverUrl: initial.coverUrl,
    mediaUrls: initial.mediaUrls ?? [],
    status: initial.status,
    book: initial.book,
    sku: initial.sku,
    ...('productVersion' in initial
      ? {
          expectedProductVersion: initial.productVersion,
          expectedSkuId: initial.skuId,
          ...(initial.bookVersion === null ? {} : { expectedBookVersion: initial.bookVersion }),
          ...(initial.editionVersion === null
            ? {}
            : { expectedEditionVersion: initial.editionVersion }),
          expectedSkuVersion: initial.skuVersion,
        }
      : {}),
  });
  const [mediaText, setMediaText] = useState(() => (initial.mediaUrls ?? []).join('\n'));
  const parsedMediaUrls = mediaText
    .split(/\r?\n/u)
    .map((url) => url.trim())
    .filter(Boolean);
  const [isBook, setIsBook] = useState(initial.book !== null);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const [priceYuan, setPriceYuan] = useState(() => (v.sku.priceMinor / 100).toFixed(2));
  const [lookupStatus, setLookupStatus] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [existingProductId, setExistingProductId] = useState<string | null>(null);
  const [existingBook, setExistingBook] = useState(false);
  const lookupPolicy = bookLookupPolicy(editingExisting, existingBook);
  // ISBN changes and unrelated edits invalidate older pending lookup results.
  const lookupSequence = useRef(createBookLookupGate());
  const manualBookFields = useRef(new Set<'title' | 'author' | 'publisher'>());
  const lastLookup = useRef<string | null>(null);
  useEffect(
    () => () => {
      lookupSequence.current.invalidate();
    },
    [],
  );
  function invalidateLookup() {
    lookupSequence.current.invalidate();
    lastLookup.current = null;
    setLookingUp(false);
  }

  function restoreDraft() {
    if (editingExisting) return;
    try {
      const pending = pendingHqDraft(staffAccountId);
      if (!pending) {
        setHasPendingDraft(false);
        return;
      }
      invalidateLookup();
      setV({
        ...pending.input,
        sku: { ...pending.input.sku, code: pending.input.sku.code ?? '' },
      });
      setMediaText((pending.input.mediaUrls ?? []).join('\n'));
      setIsBook(Boolean(pending.input.book));
      setPriceYuan((pending.input.sku.priceMinor / 100).toFixed(2));
      setExistingBook(false);
      setExistingProductId(null);
      setLookupStatus('');
      setHasPendingDraft(true);
      setError('已恢复总部上次未确认的草稿；请核对后使用原请求重试。');
    } catch (error) {
      setHasPendingDraft(true);
      setError(error instanceof Error ? error.message : '总部待确认商品草稿读取失败');
    }
  }

  useEffect(() => {
    if (!editingExisting) restoreDraft();
  }, [editingExisting, staffAccountId]);

  function updateBook(field: 'title' | 'author' | 'isbn' | 'publisher', value: string) {
    if (field === 'isbn') {
      invalidateLookup();
    } else {
      // A pending lookup may still fill untouched fields, but never these.
      manualBookFields.current.add(field);
    }
    setV((current) => ({
      ...current,
      name: !editingExisting && field === 'title' ? value : current.name,
      book: {
        title: field === 'title' ? value : (current.book?.title ?? ''),
        author: field === 'author' ? value : (current.book?.author ?? ''),
        isbn: field === 'isbn' ? value || null : (current.book?.isbn ?? null),
        publisher: field === 'publisher' ? value || null : (current.book?.publisher ?? null),
      },
    }));
    if (field === 'isbn') {
      setLookupStatus('');
      setExistingProductId(null);
      setExistingBook(false);
    }
  }

  async function lookupBook(force = false) {
    if (!lookupPolicy.canLookUp || hasPendingDraft) return;
    const raw = v.book?.isbn ?? '';
    const isbn = normalizeIsbn(raw);
    if (!isbn) {
      setLookupStatus('请输入图书编码后再检索。');
      return;
    }
    if (!isValidIsbn(isbn)) {
      setLookupStatus('图书编码格式不正确，请检查 ISBN / 图书条码。');
      return;
    }
    // Enter followed by blur must not query the same unchanged ISBN twice.
    // An explicit button retry is allowed after a not-found or failure.
    if (!force && lastLookup.current === isbn) return;
    if (lookupSequence.current.isInFlight(isbn)) return;
    // A newer request may start immediately, even for an invalidated ISBN.
    const request = lookupSequence.current.start(isbn);
    setLookingUp(true);
    setLookupStatus('正在检索系统已有图书资料…');
    try {
      const result = await lookupBookData(token, isbn);
      if (!lookupSequence.current.current(request)) return;
      lastLookup.current = isbn;
      if (!result.book) {
        setExistingProductId(null);
        setExistingBook(false);
        setLookupStatus('系统中未找到该编码的资料，请手动填写必填字段。');
        return;
      }
      setExistingBook(result.source === 'LOCAL');
      setExistingProductId(result.existingProductId);
      const book = result.book;
      setV((current) => {
        const currentBook = current.book ?? { title: '', author: '', isbn, publisher: null };
        const keepManual = (field: 'title' | 'author' | 'publisher', incoming: string): string => {
          return manualBookFields.current.has(field) ? String(currentBook[field] ?? '') : incoming;
        };
        return {
          ...current,
          name: editingExisting ? current.name : keepManual('title', book.title),
          // Upstream covers are not applied automatically: their commercial
          // reuse terms are unverified. Only an already-owned local cover is kept.
          coverUrl:
            result.source === 'LOCAL' && !current.coverUrl ? book.coverUrl : current.coverUrl,
          book: {
            ...currentBook,
            isbn,
            title: keepManual('title', book.title),
            publisher: keepManual('publisher', book.publisher ?? '') || null,
            author: keepManual('author', book.author ?? ''),
          },
        };
      });
      setLookupStatus(
        result.source === 'LOCAL'
          ? '该图书已存在，不能重复创建。请查看或编辑已有图书。'
          : result.source === 'OPEN_LIBRARY'
            ? '已从 Open Library 回填资料；价格不自动填入，请人工确认。'
            : '已从系统现有资料回填，请确认后再保存。',
      );
    } catch {
      if (lookupSequence.current.current(request)) {
        lastLookup.current = isbn;
        setLookupStatus('图书资料检索失败，请手动填写必填字段。');
      }
    } finally {
      // Only the active request may clear its own busy state.
      if (lookupSequence.current.finish(request)) setLookingUp(false);
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canSubmitHqProductEdit(savingRef.current)) return;
    setError('');
    if (lookingUp) {
      setError('图书资料检索完成前不能保存。');
      return;
    }
    if (lookupPolicy.blockDuplicateCreate) {
      setError('该图书已存在，不能通过新增表单重复创建。请查看或编辑已有图书。');
      return;
    }
    const nextPriceMinor = parseYuanToMinor(priceYuan);
    if (nextPriceMinor === null) {
      setError('价格请输入 0.00 至 21474836.47 元，最多两位小数。');
      return;
    }
    if (
      parsedMediaUrls.length > 12 ||
      new Set(parsedMediaUrls).size !== parsedMediaUrls.length ||
      parsedMediaUrls.some((url) => !isPreviewableProductImage(url))
    ) {
      setError('商品详情图片最多 12 张，不能重复；只能使用无签名参数的公开 HTTPS 图片地址。');
      return;
    }
    if (isBook && !v.book?.isbn) {
      setError('图书编码为必填项。');
      return;
    }
    const next = applyCatalogDraftDefaults(
      {
        ...v,
        mediaUrls: parsedMediaUrls,
        sku: { ...v.sku, priceMinor: nextPriceMinor },
      },
      editingExisting,
    );
    savingRef.current = true;
    onBusyChange?.(true);
    setSaving(true);
    let draftKey: string | null = null;
    try {
      const submitProduct = async (input: AdminProductInput) => {
        if (editingExisting) {
          await onSave(input, crypto.randomUUID());
          return;
        }
        const pending = reserveHqDraft(staffAccountId, input);
        draftKey = pending.requestKey;
        setHasPendingDraft(true);
        await onSave(pending.input, pending.requestKey);
        clearHqDraft(staffAccountId, pending.requestKey);
        setHasPendingDraft(false);
      };
      if (!isBook) {
        const nonBook = { ...next };
        nonBook.book = null;
        delete nonBook.expectedBookVersion;
        delete nonBook.expectedEditionVersion;
        if (editingExisting) {
          await onSave(adminProductUpdateInputSchema.parse(nonBook), crypto.randomUUID());
        } else {
          await submitProduct(nonBook);
        }
      } else if (editingExisting) {
        await onSave(
          adminProductUpdateInputSchema.parse({
            ...next,
            name: next.book?.title ?? next.name,
            book: omitUnchangedBookAuthor(next.book, initialBookAuthor),
          }),
          crypto.randomUUID(),
        );
      } else {
        await submitProduct({
          ...next,
          name: next.book?.title ?? next.name,
          sku: { ...next.sku, code: undefined },
        });
      }
    } catch (reason) {
      if (
        draftKey &&
        reason instanceof CatalogApiError &&
        [400, 401, 403, 409, 422].includes(reason.status)
      ) {
        try {
          clearHqDraft(staffAccountId, draftKey);
          setHasPendingDraft(false);
        } catch {
          setError('商品创建已被拒绝，但本地待确认记录无法清除，请停止并核对。');
          return;
        }
      }
      if (reason instanceof CatalogApiError && reason.status === 409) {
        setStale(true);
        setError(reason.message || '商品或图书资料冲突，不能覆盖。');
      } else {
        setError(
          reason instanceof CatalogApiError
            ? reason.message
            : reason instanceof Error
              ? reason.message
              : '保存结果未确认；原请求已保留，请勿创建新的重复草稿。',
        );
      }
    } finally {
      savingRef.current = false;
      onBusyChange?.(false);
      setSaving(false);
    }
  }
  function setProductType(next: boolean) {
    invalidateLookup();
    manualBookFields.current.clear();
    setLookupStatus('');
    setExistingProductId(null);
    setExistingBook(false);
    setIsBook(next);
    if (!next) setV((current) => ({ ...current, book: null }));
    else if (v.book === null) {
      setV((current) => ({
        ...current,
        book: { title: '', author: '', isbn: null, publisher: null },
      }));
    }
  }

  return (
    <form className="cms-form" onSubmit={(e) => void submit(e)}>
      <h3>{'id' in initial ? '编辑商品' : '新增商品'}</h3>
      {!editingExisting && hasPendingDraft && (
        <p>
          上次草稿创建结果未确认，请勿重新生成请求。
          <button type="button" disabled={saving} onClick={restoreDraft}>
            恢复上次提交内容
          </button>
        </p>
      )}

      {!editingExisting && (
        <fieldset className="product-type">
          <legend>商品类型</legend>
          <label>
            <input
              type="radio"
              name="productType"
              checked={isBook}
              disabled={saving}
              onChange={() => setProductType(true)}
            />
            图书商品
          </label>
          <label>
            <input
              type="radio"
              name="productType"
              checked={!isBook}
              disabled={saving}
              onChange={() => setProductType(false)}
            />
            普通商品
          </label>
        </fieldset>
      )}

      {isBook && (
        <section className="form-section">
          <h4>图书识别</h4>
          <label>
            图书编码（ISBN / 可扫描条码）
            <div className="isbn-row">
              <input
                required
                autoFocus={!editingExisting && !v.book?.isbn}
                inputMode="text"
                value={v.book?.isbn ?? ''}
                disabled={saving}
                onChange={(e) => updateBook('isbn', e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    if (!savingRef.current && lookupPolicy.canLookUp) void lookupBook();
                  }
                }}
                onBlur={() => {
                  if (!savingRef.current && lookupPolicy.canLookUp) void lookupBook();
                }}
              />
              {lookupPolicy.canLookUp && (
                <button
                  type="button"
                  disabled={lookingUp || saving}
                  onClick={() => void lookupBook(true)}
                >
                  {lookingUp ? '检索中…' : '检索已有资料'}
                </button>
              )}
            </div>
            {lookupStatus && <small role="status">{lookupStatus}</small>}
            {existingProductId && (
              <>
                <small role="alert">该 ISBN 已有商品，请使用已有商品，不要重复创建。</small>
                <small className="isbn-hint">
                  仅已有 ISBN 的商品可直接打开；未登记 ISBN 的旧商品暂不支持通过扫码关联。
                </small>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void onOpenExisting(existingProductId)}
                >
                  查看或编辑已有图书（不会自动合并）
                </button>
              </>
            )}
          </label>
          <label>
            图书名称
            <input
              required
              value={v.book?.title ?? ''}
              disabled={saving}
              onChange={(e) => updateBook('title', e.target.value)}
            />
          </label>
          <label>
            作者
            <input
              required={!legacyNullAuthor}
              value={v.book?.author ?? ''}
              disabled={saving}
              onChange={(e) => updateBook('author', e.target.value)}
            />
          </label>
          <label>
            出版社
            <input
              value={v.book?.publisher ?? ''}
              disabled={saving}
              onChange={(e) => updateBook('publisher', e.target.value)}
            />
          </label>
        </section>
      )}

      <section className="form-section">
        <h4>销售设置</h4>
        {!(!editingExisting && isBook) && (
          <label>
            商品名
            <input
              required
              value={v.name}
              disabled={saving}
              onChange={(e) => {
                invalidateLookup();
                setV({ ...v, name: e.target.value });
              }}
            />
          </label>
        )}
        <label>
          参考价（人民币元，不覆盖门店售价）
          <input
            inputMode="decimal"
            required
            value={priceYuan}
            disabled={saving}
            onChange={(e) => {
              // Price is always manual; it is never taken from a lookup result.
              setPriceYuan(e.target.value);
            }}
          />
        </label>
        <label>
          SKU 名称
          <input
            required
            value={v.sku.name}
            disabled={saving}
            onChange={(e) => {
              invalidateLookup();
              setV({ ...v, sku: { ...v.sku, name: e.target.value } });
            }}
          />
        </label>
        {(editingExisting || !isBook) && (
          <label>
            SKU 编码
            <input
              required
              value={v.sku.code}
              disabled={saving}
              onChange={(e) => {
                invalidateLookup();
                setV({ ...v, sku: { ...v.sku, code: e.target.value } });
              }}
            />
          </label>
        )}
        <label>
          SKU 状态（销售可用性）
          <select
            value={v.sku.status}
            disabled={saving}
            onChange={(e) => {
              invalidateLookup();
              setV({
                ...v,
                sku: { ...v.sku, status: e.target.value === 'ACTIVE' ? 'ACTIVE' : 'INACTIVE' },
              });
            }}
          >
            <option value="ACTIVE">启用</option>
            <option value="INACTIVE">停用</option>
          </select>
        </label>
        <label className="check-row">
          <input
            type="checkbox"
            checked={v.sku.availableForSale}
            disabled={(!editingExisting && isBook) || saving}
            onChange={(e) => {
              invalidateLookup();
              setV({ ...v, sku: { ...v.sku, availableForSale: e.target.checked } });
            }}
          />
          可售标志（不改变支付/交易开关）
        </label>
        {editingExisting && (
          <label>
            展示状态
            <select
              value={v.status}
              disabled={saving}
              onChange={(e) => {
                invalidateLookup();
                setV({
                  ...v,
                  status:
                    e.target.value === 'ACTIVE'
                      ? 'ACTIVE'
                      : e.target.value === 'INACTIVE'
                        ? 'INACTIVE'
                        : 'DRAFT',
                });
              }}
            >
              <option value="DRAFT">草稿</option>
              <option value="ACTIVE">已上架</option>
              <option value="INACTIVE">已停用</option>
            </select>
          </label>
        )}
        <p className="isbn-hint">库存数量只能在库存页面管理，本页不会修改库存。</p>
      </section>

      <details className="optional-details">
        <summary>选填资料（简介、封面、详情图片）</summary>
        <label>
          简介
          <textarea
            value={v.description ?? ''}
            disabled={saving}
            onChange={(e) => {
              invalidateLookup();
              setV({ ...v, description: e.target.value || null });
            }}
          />
        </label>
        <label>
          封面 URL
          <input
            type="url"
            value={v.coverUrl ?? ''}
            disabled={saving}
            onChange={(e) => {
              invalidateLookup();
              setV({ ...v, coverUrl: e.target.value || null });
            }}
          />
        </label>
        <label>
          详情图片（每行一张，最多 12 张；仅使用已上传的公开 HTTPS 地址）
          <textarea
            aria-label="商品详情图片地址"
            rows={5}
            value={mediaText}
            disabled={saving}
            onChange={(event) => {
              invalidateLookup();
              setMediaText(event.target.value);
            }}
          />
        </label>
        {!!parsedMediaUrls.length && (
          <div aria-label="商品详情图片预览" className="product-image-previews">
            {parsedMediaUrls.map((url, index) =>
              isPreviewableProductImage(url) ? (
                <img
                  key={`${index}:${url}`}
                  src={url}
                  alt={`商品详情图 ${index + 1}`}
                  loading="lazy"
                />
              ) : (
                <span key={`${index}:${url}`} role="status">
                  第 {index + 1} 张图片地址无效
                </span>
              ),
            )}
          </div>
        )}
      </details>

      {error && <p role="status">{error}</p>}
      {stale && (
        <button type="button" onClick={onReload} disabled={saving}>
          重新加载最新商品资料
        </button>
      )}
      <footer className="drawer-footer">
        <button type="button" onClick={onCancel} disabled={saving}>
          取消
        </button>
        <button disabled={stale || lookingUp || existingBook || saving}>
          {saving ? '保存中…' : '保存'}
        </button>
      </footer>
    </form>
  );
}
