import { useSyncExternalStore } from 'react';

type Language = 'zh-CN' | 'en';
const storageKey = 'xiaohai_staff_language';
const eventName = 'xiaohai-language-change';
const messages: Readonly<Record<string, string>> = {
  "工作台": "Workbench",
  "总部运营后台": "HQ Administration",
  "小海童话": "Xiaohai Fairytale",
  "小海童话 · 总部": "Xiaohai Fairytale · HQ",
  "统一管理门店、商品与日常运营。": "Manage stores, products and daily operations.",
  "登录账号": "Login account",
  "密码": "Password",
  "登录中…": "Signing in…",
  "登录后台": "Sign in",
  "退出": "Sign out",
  "概览": "Overview",
  "业务": "Operations",
  "内容": "Content",
  "商业": "Commerce",
  "系统": "System",
  "总部功能导航": "HQ navigation",
  "总部运营 /": "HQ operations /",
  "组织 / 门店": "Organization / Stores",
  "图书 / 商品": "Books / Products",
  "库存 / 进销存": "Inventory",
  "美萍导入预检查": "Meiping import review",
  "订单": "Orders",
  "用户": "Users",
  "动画 / 内容": "Animation / Content",
  "租借": "Rentals",
  "自提 / 配送": "Pickup / Delivery",
  "加盟": "Franchise",
  "支付 / 退款": "Payments / Refunds",
  "佣金 / 提现": "Commission / Withdrawals",
  "财务控制": "Finance",
  "CMS / 运营": "CMS / Operations",
  "Staff / 权限": "Staff / Permissions",
  "系统 / 审计": "System / Audit",
  "无法登录，请检查账号和密码，或稍后重试。": "Unable to sign in. Check your credentials or try again.",
  "正在确认登录状态…": "Checking sign-in status…",
  "暂时无法进入后台": "Unable to access HQ",
  "暂时无法进入门店工作台": "Unable to access the store workspace",
  "无法确认登录状态，请检查网络后重试。": "Unable to verify your session. Check your network and retry.",
  "重试": "Retry",
  "退出登录": "Sign out",
  "胖竹门店工作台": "Pangzhu Store Workspace",
  "登录后即可查看和管理您负责的门店。": "Sign in to view and manage your assigned stores.",
  "请使用门店员工账号登录": "Sign in with your store staff account.",
  "登录失败，请检查账号和密码，或稍后重试。": "Sign-in failed. Check your credentials or try again.",
  "进入工作台": "Sign in",
  "胖竹书店": "Pangzhu Bookstore",
  "门店工作台": "Store Workspace",
  "门店模块": "Store navigation",
  "当前门店": "Current store",
  "无可用门店": "No available stores",
  "正在加载授权门店…": "Loading authorized stores…",
  "当前账号没有可访问门店": "This account has no accessible stores.",
  "当前账号无门店访问权限，请退出并使用门店员工账号登录。": "This account has no store access. Sign out and use a store staff account.",
  "暂时无法加载门店，请刷新页面重试。": "Unable to load stores. Refresh and retry.",
  "门店权限": "Store access",
  "没有可用门店": "No available stores",
  "请使用已分配门店的员工账号登录，或联系管理员。": "Use an account assigned to a store, or contact your administrator.",
  "图书查询": "Book search",
  "本店商品资料": "Store catalog",
  "商品纠错申请": "Product corrections",
  "库存": "Inventory",
  "订单 / 自提 / 配送": "Orders / Pickup / Delivery",
  "门店运营": "Store operations",
  "迁移资料审核": "Migration review",
  "员工管理": "Staff management",
  "员工与权限": "Staff and permissions",
  "管理员工账号、角色与授权范围。当前账号无法修改自身的关键权限。": "Manage staff accounts, roles and access scopes. You cannot change your own critical permissions.",
  "登录账号搜索": "Search login accounts",
  "全部状态": "All statuses",
  "启用": "Enabled",
  "停用": "Disabled",
  "筛选": "Filter",
  "创建员工账号": "Create staff account",
  "初始密码": "Initial password",
  "创建后立即启用": "Enable immediately",
  "新账号创建后，需要分配角色与授权范围才能使用相应功能。": "Assign roles and access scopes to the new account before use.",
  "员工账号": "Staff accounts",
  "状态": "Status",
  "角色": "Roles",
  "授权范围": "Access scope",
  "操作": "Actions",
  "无": "None",
  "查看详情": "View details",
  "当前筛选条件下没有员工账号。": "No staff accounts match the filter.",
  "员工详情 ·": "Staff details ·",
  "账号编号": "Account ID",
  "状态：": "Status:",
  "角色：": "Roles:",
  "授权范围：": "Access scope:",
  "查看授权对象编号": "View access scope IDs",
  "最近登录：": "Last sign-in:",
  "停用账号": "Disable account",
  "启用账号": "Enable account",
  "当前登录账号禁止自我停用 / 自改 Role / 自改 Scope。": "You cannot disable your own account or change your own roles or scopes.",
  "新密码": "New password",
  "重置密码": "Reset password",
  "更新角色": "Update roles",
  "授权范围类型": "Access scope type",
  "总部全局范围（仅用于总部岗位）": "Global access (HQ roles only)",
  "指定门店范围": "Specific store access",
  "区域 / 加盟商高级范围": "Advanced region / franchisee scope",
  "指定门店": "Specific stores",
  "门店岗位只能勾选获授权门店；服务端会拒绝总部权限与门店范围混用。": "Store roles may select authorized stores only. The server rejects mixed HQ permissions and store scopes.",
  "暂无可选择的门店，请刷新后重试。": "No stores available. Refresh and retry.",
  "区域 / 加盟商高级范围（每行一个）": "Advanced region / franchisee scope (one per line)",
  "仅在选择高级范围时读取；不得填写 GLOBAL 或 STORE。": "Only used for advanced scopes. Do not enter GLOBAL or STORE.",
  "保存授权范围": "Save access scope",
  "角色与权限": "Roles and permissions",
  "创建角色": "Create role",
  "角色标识": "Role identifier",
  "显示名称": "Display name",
  "说明": "Description",
  "无权限": "No permissions",
  "取消编辑": "Cancel editing",
  "编辑角色": "Edit role",
  "保存角色与权限": "Save role and permissions",
  "权限目录：": "Permission directory:",
  "暂无": "None",
  "权限选择": "Select permissions",
  "全部数据": "All data",
  "指定区域": "Specific regions",
  "指定加盟商": "Specific franchisees",
  "正在加载员工与权限…": "Loading staff and permissions…",
  "加载失败": "Loading failed",
  "详情加载失败": "Unable to load details",
  "正在创建员工账号…": "Creating staff account…",
  "创建失败": "Creation failed",
  "正在更新账号状态…": "Updating account status…",
  "状态更新失败": "Status update failed",
  "正在重置密码…": "Resetting password…",
  "密码已重置；密码明文不会返回或写入日志。": "Password reset. Plaintext passwords are not returned or logged.",
  "密码重置失败": "Password reset failed",
  "正在更新角色…": "Updating roles…",
  "角色已更新。": "Roles updated.",
  "Role 更新失败": "Role update failed",
  "请至少选择一家门店": "Select at least one store.",
  "正在更新授权范围…": "Updating access scope…",
  "授权范围已更新，新的门店范围将在该账号下次登录时生效。": "Access scope updated. New store access applies on the next sign-in.",
  "授权范围已更新。": "Access scope updated.",
  "请求失败": "Request failed",
  "授权范围更新失败": "Access scope update failed",
  "授权范围更新失败，请检查员工详情中的提示。": "Access scope update failed. Check the staff details for guidance.",
  "正在创建角色…": "Creating role…",
  "角色创建失败": "Role creation failed",
  "正在更新角色权限…": "Updating role permissions…",
  "角色更新失败": "Role update failed",
  "无法加载门店列表，请刷新后重试。": "Unable to load stores. Refresh and retry.",
  "请选择可访问门店": "Select an accessible store.",
  "正在加载实时运营摘要…": "Loading operational summary…",
  "实时运营摘要已更新": "Operational summary updated.",
  "可售库存": "Available stock",
  "暂无库存数据": "No inventory data",
  "低库存": "Low stock",
  "待履约": "Pending fulfillment",
  "暂无订单数据": "No order data",
  "进行中租借": "Active rentals",
  "暂无租借数据": "No rental data",
  "尚未分配可用门店": "No store assigned",
  "请使用门店员工账号登录，或联系管理员确认门店权限。": "Sign in with a store staff account or contact your administrator.",
  "门店实时运营摘要": "Store operational summary",
  "当前账号没有此模块的访问权限": "This account cannot access this module",
  "门店实时运营摘要与日常工作入口": "Store summary and daily work",
  "书名、作者、出版社、ISBN / 条码查询当前门店库存": "Search local stock by title, author, publisher, ISBN or barcode",
  "维护本店已建立库存关联的图书和商品资料": "Manage products linked to this store",
  "日常商品资料纠错与独立复核（采纳不生效）": "Submit and review product corrections",
  "当前门店库存余额、出库与调整入口": "View store stock and inventory operations",
  "当前门店预约、借出、归还与逾期处理": "Manage reservations, loans and returns",
  "当前门店订单履约、自提核验、配送与区域费用": "Manage fulfillment, pickup and delivery",
  "采购收货、低库存、盘点、调拨与库存流水": "Receipts, low stock, stocktakes, transfers and inventory history",
  "门店内审核美萍历史迁移草稿、纠错建议和独立复核": "Review historical Meiping migration records"
};
function getLanguage(): Language {
  try {
    return localStorage.getItem(storageKey) === 'en' ? 'en' : 'zh-CN';
  } catch {
    return 'zh-CN';
  }
}
let language = getLanguage();
function subscribe(listener: () => void) {
  window.addEventListener(eventName, listener);
  return () => window.removeEventListener(eventName, listener);
}
function snapshot() {
  return language;
}
function setLanguage(next: Language) {
  language = next;
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // The in-memory preference still works when storage is unavailable.
  }
  document.documentElement.lang = next;
  window.dispatchEvent(new Event(eventName));
}
if (typeof document !== 'undefined') document.documentElement.lang = language;

export function translate(value: string, selected: Language): string {
  if (selected !== 'en') return value;
  if (Object.prototype.hasOwnProperty.call(messages, value)) return messages[value]!;
  const count = /^已加载 (\d+) 个员工账号、(\d+) 个角色、(\d+) 个权限$/.exec(value);
  if (count) return `Loaded ${count[1]} staff accounts, ${count[2]} roles, ${count[3]} permissions`;
  const prefix = value.indexOf('：');
  if (prefix > 0) {
    const label = value.slice(0, prefix);
    if (Object.prototype.hasOwnProperty.call(messages, label))
      return `${messages[label]}: ${value.slice(prefix + 1)}`;
  }
  return value;
}
export function useTranslation() {
  const selected = useSyncExternalStore(subscribe, snapshot, () => 'zh-CN' as const);
  return (value: string) => translate(value, selected);
}
export function LanguageSelector() {
  const selected = useSyncExternalStore(subscribe, snapshot, () => 'zh-CN' as const);
  return (
    <select aria-label="Language / 语言" value={selected}
      onChange={(event) => setLanguage(event.target.value === 'en' ? 'en' : 'zh-CN')}>
      <option value="zh-CN">中文</option>
      <option value="en">English</option>
    </select>
  );
}
