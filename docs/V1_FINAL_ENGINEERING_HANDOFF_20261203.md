# 小海童话 V1 最终工程交付（综合交接）

日期：2026-12-03（Asia/Shanghai）

结论：**工程候选、受保护本机制品、东门店旧书离线预检和双店 UAT
最小初始化/回收器均已准备；正式 CI、现场权限初始化、生产环境、经营数据
切换及微信发布仍需一次集中授权。当前生产与微信发布 NO-GO。** 本交接不授权
合并、部署、Registry 写入、共享数据库写入、生产配置修改或微信上传/发布。

## Completed

### 1. 精确首发代码候选

| 项目 | 精确身份 |
| --- | --- |
| 基线 | `f52b306bb74bd7b91f38eb08b6cdc613bb2d518b` |
| 已保留集成分支提交 | `747ba061bee7435e28fa84dff46530714371a893` |
| R2 实际代码 patch | `docs/release-candidates/v1-f52-business-candidate-r2.patch` |
| patch SHA-256 | `b68f9648394d2a9d7befd05077fb05ff7e9770de72eab3dfde07e9542d9aa459` |
| 精确应用后 tree | `e0fde3d1aa0bc4135a346b16858baabe00ef0771` |
| 实际差异 | 62 files，+5726 / -270 |
| 数据库变化 | 无；沿用已存在的 0041–0043，排除 0044–0049 |

R2 包含已复审的首次库存幂等/并发、事务锁内 RBAC 重校验、食品库存冻结及
HQ 编辑器生命周期修复。整个 integration 分支不是发布候选。

### 2. 现有本机制品已固化

受保护目录：
`final-candidate-r2-e0fde3d1aa0bc4135a346b16858baabe00ef0771-20261203T042416Z`
（目录 0700，文件 0600）。

| 制品 | SHA-256 / 身份 | 状态 |
| --- | --- | --- |
| API Docker tar | `63e12701910d141666f7dce492bb3d21adec9c3f08067f3c1ca86b22f70bf971` | linux/amd64；config `sha256:dbe6d13ef6278693226bdb52bb485d65b7fa92df02c89d895b9f57bf39d9b586`；tar validate PASS |
| Worker Docker tar | `e6167e81e59e043ce0ffc94bbcd8ffda15497cddc7a92278e7fe94b54e2b6d47` | linux/amd64；config `sha256:8a340d1694e8f8c2de83a96a21b02af4ab518834a3a11ec21857d153c27269cd`；tar validate PASS |
| Store Web | `915325941762cfb08a2955cb84e381f387b76b4df8a35bb55956964ea326de32` | 本地候选归档 |
| HQ Web | `6cd16bdd4731345442a7ee9f147182af829251cd5e9cd2da3606062ebb1c1e67` | 本地候选归档 |
| Mini Program source | `32ca98b5077f0424eabc2b1212f0828f0af53f7f7e09dd439287507988d5715c` | 本地候选归档；未上传 |
| 本机制品收据 | `e2178621d66551818d9eb7c00068be94c94d89cbefac5ab3329bf916130d1361` | PASS |
| 全目录 SHA256SUMS | `24661ef0cca762c3f5c12068afb09991178f121507af4277876466d3e4670b93` | PASS |

本地 Docker 构建存在已记录偏差：BuildKit syntax frontend 获取超时后，仅删除
Dockerfile 第一行 syntax directive，并以已缓存的精确 Node base digest 和
`--pull=false` 构建。原 Dockerfile SHA 为
`10b24f86b75342dc27bba65a0f3f6c0aa15d2765eab710377c72097a47e0971b`，
本地有效副本 SHA 为
`c3328a058e7b5d8295ede456fa4c48550b05c42dc80452c69dd4a8794f83f819`。
因此这些归档仅是本地候选证据，正式 CI 必须从原 Dockerfile 重建，禁止直接
把本地归档认定为正式发布制品。

### 3. 东门店旧书离线转换、预检与库存对账

源文件 SHA-256：
`af1facec27dc6850650bc9c28a0ec5357c191dfbdd89d5ecd27b55a7553c2a5b`。
原件未修改，并已复制到受保护目录。

原工作簿第一表是汇总页，而现有美萍解析器只读取第一表。已把第二表
“旧书建档候选”转换为单表契约副本，保留来源及盘点字段：

- 转换 XLSX SHA-256：
  `ba174e3c14f0629235440b2e1fa5eb05d8ab458838869ec08f73d355256553f8`
- 契约 CSV SHA-256：
  `fb840885b531cdbda42eabc94a747979831e02526eef834ac81cef13a85d23ae`
- 库存核对 CSV SHA-256：
  `16db6bd0e2521cb756ef2085a2181632db74e82e50efa2386107941feba4ae8f`
- 预检报告 SHA-256：
  `8fb3b61e2ff0a2550e5f3576493e0b6f6ddfa8d9c1ad087d57ce361510a9e7d4`

预检：924 行均为 BOOK / CREATE_CANDIDATE；0 blocking、0 sale-blocked、
385 行元数据提示（作者缺失 322、出版社缺失 377、其中两项同时缺失 314）。
无空书名、空条码、重复条码、非法价格或非法盘点数量。

全工作簿对账：1,004 条原记录、实盘候选总数 1,140 本；其中首发旧书候选
924 行 / 982 本，零价暂缓 6 行 / 6 本，自家出版待定 23 行 / 152 本。
现有解析器固定生成“每行计划 1 本”，所以其 924 本只是待审核计划，不是
实盘数量；与源候选 982 本相差 58。本轮没有执行导入、没有正式 Store ID/code，
也没有访问数据库。

### 4. 双店 UAT 最小权限初始化/回收器

Fred 评论 `7367127301` 的原则批准要求同一经审核工具负责创建及回收。已新增：

- 实现：`apps/api/src/operations/two-store-uat-bootstrap.ts`
- 实现 SHA-256：
  `6022019067d685f8715b4668a3a1ed39cc8062db5a1727f46b8c15b8aff1ed8d`
- 清单：`docs/release-candidates/two-store-uat-bootstrap-v1-manifest.json`
- 清单 SHA-256：
  `470fe8dcad5067938cca0d5e95c5e715448374e500603ac208fa4bff29b3bcb3`

它只允许一个固定 UAT 角色、两个模拟账号，各账号仅绑定各自 STORE，固定权限为
`stores.read`、`catalog.edit`、`inventory.read`、`inventory.adjust`、
`inventory.receive`、`inventory.stocktake`。门店账号不能获得 GLOBAL。

现场执行必须同时满足：Staging、loopback 数据库隧道、精确数据库名、批准评论、
执行 ID、启用且具有 GLOBAL + `staff.manage` 的审计操作者、两个不同 ACTIVE
Store UUID、全新 UAT 登录名、共享 RBAC 锁和专用初始化锁。任何既有角色/账号
冲突立即停止，不修改既有身份。RETIRE 会先重新核对精确角色权限、账号角色、
STORE scope 及 Store 绑定，再禁用账号并递增 `sessionVersion`，保留审计历史。
密码只从环境读取，不写入清单或输出。

此工具不属于精确 R2 产品 tree，尚未在 Staging 执行；必须由 Fred 对上述精确
SHA 复审，并由 Owner 对现场精确输入和单次写入另行授权。

### 5. Issue 与首发边界

2026-12-03 只读核对：#32、#33、#34、#35、#70、#116、#208、#245 均为 OPEN。

- #245 的 f52 四端 Staging 恢复已完成，不再迭代发布执行器。
- #208 的 R2 源码修复已获源码层认可；上述初始化器尚待精确复审/现场授权。
- #34 的离线来源、转换、预检和数量对账已补齐；正式导入仍未授权。
- #32/#35 仍缺精确候选的微信上传、审核、真机和发布证据。
- #33/#245 的生产隔离、容量、备份/恢复、监控及 TLS 仍未验收。
- #70 仍需真实经营图片的来源、BOS/微信域名和真机弱网验收；无合规图片时必须
  明确采用占位/无图首发，不能把演示图当经营数据。
- 首发继续关闭交易写入、支付/退款、租借交易、佣金提现、AI 作品创建、食品
  交易/库存写入及自家出版社新书；已有发布内容可读。

### 6. 生产 TLS 最小解决方案

2026-12-03T07:16:34Z 只读复核：`api.pamboo.asia` A 记录为
`47.238.143.29`，HTTP 80 正确 308 到 HTTPS；但 443 返回 TLS internal alert 80，
没有 peer certificate，`/health` 和 `/ready` 均为 HTTP 000。对照主机
`staging-api.pamboo.asia` 在同一时刻 HTTPS health 200 且证书有效。

最小修复不是应用代码变更：由生产 Owner 在现有 edge/Caddy 中为
`api.pamboo.asia` 配置精确站点/SNI 和现有 API upstream，确认 80/443 入站、
ACME challenge、证书存储权限及 DNS 后签发/加载有效证书。完成后只读核验：
证书链、CN/SAN、有效期、TLS、`/health`、`/ready` 和小程序生产 request domain。
如果无法证明 upstream、生产隔离或证书路径正确则停止；不得通过关闭 TLS 校验、
使用 Staging 证书或 DevTools 域名绕过来上线。

## Files Changed

- `apps/api/src/operations/two-store-uat-bootstrap.ts`
- `apps/api/test/two-store-uat-bootstrap.integration.test.ts`
- `apps/api/package.json`
- `docs/release-candidates/two-store-uat-bootstrap-v1-manifest.json`
- `docs/release-candidates/v1-f52-business-candidate-r2-release-manifest.json`
- `docs/V1_FINAL_DELIVERY_READINESS.md`
- `docs/V1_FINAL_ENGINEERING_HANDOFF_20261203.md`

工作区已有的私有 Mini Program AppID 配置和未跟踪验收证据均未修改或提交。

## Database Changes

无 schema/migration 变化；未生成、重编号或执行迁移。没有访问 Staging/生产数据库，
没有写入共享数据库。新增测试只使用本机临时 PostgreSQL、tmpfs 和临时子数据库，
结束后已删除精确容器。

## Tests

| 验证 | 结果 |
| --- | --- |
| 既有精确 R2 验证 | 沿用：Contracts 75/75、API 281/281、Admin 106/106、Store 93/93、Miniapp 238/238、隔离 PG 24/24、Playwright 2/2 PASS；未重复 |
| API TypeScript typecheck（含新初始化器） | PASS |
| 新初始化器 ESLint / Prettier | PASS |
| 新初始化器隔离 PostgreSQL | 3/3 PASS |
| 缺少 GLOBAL | PASS：事务失败且无角色/账号残留 |
| 正常初始化 | PASS：1 role、2 STORE-only accounts、固定 6 permissions、审计完整 |
| 重复初始化 | PASS：冲突即停止，无新增账号 |
| 回收与会话撤销 | PASS：两账号 disabled，sessionVersion 0→1；重复回收不再次递增 |
| 生产/远端数据库门禁 | PASS：打开连接前拒绝 |
| 东门店离线预检 | PASS：924 candidates、0 blocking；无 DB 访问 |
| 正式 GitHub 精确候选 CI | **NOT RUN**；当前没有 exact-tree actual-code PR/commit 授权 |

首次隔离测试启动误传 `APP_ENV=test`，被配置 schema 在测试收集阶段拒绝；没有运行
测试夹具。改为配置允许、且仍受一次性本地数据库守卫约束的 `APP_ENV=dev` 后，
实际 3/3 PASS。另一次夹具初始化发现迁移已含权限目录，测试改为安全
`onConflictDoNothing + select` 后 PASS；产品初始化器未修改权限目录。

## Security & Permissions

- 未输出、保存或提交令牌、真实密码、私有 AppID 或数据库凭据。
- 所有新增经营数据和执行证据位于 0700/0600 受保护目录。
- CSV 对公式注入字符做前缀转义；原 XLSX 未修改。
- 初始化器不修改既有角色/账号，不授予 Store GLOBAL，不降低正常 RBAC 授权上限，
  仅在 Owner 对精确 SHA/输入批准后执行固定一次性路径。
- 回收保留审计历史并通过账号禁用 + sessionVersion 轮转立即使旧会话失效。
- 未部署、未推送镜像、未修改 Registry、Variables、生产配置或 `STAGING_READY`；
  未增加费用。

## Known Issues

1. 正式 GitHub exact-candidate CI 尚未运行；本地制品不能替代正式 CI 制品。
2. 初始化器有原则设计批准，但 exact SHA 和现场输入尚未获得执行授权。
3. 生产 TLS 当前失败且无 peer certificate；生产 API 不可供小程序正式版使用。
4. 生产隔离、容量、Secrets、DB/Redis/BOS、备份恢复和监控没有完成现场验收。
5. 东门 385 行存在作者/出版社元数据提示；正式 Store UUID/code 和冻结时点待确认。
6. 微信合法 AppID、主体/类目/备案、域名、隐私、审核账号、真机矩阵及发布选择需要
   微信管理员本人完成。
7. 真实经营图片及 BOS/微信域名证据尚未闭环。

## Decisions Needed

请求 Fred 与 Owner **一次集中批准以下有依赖顺序的交付范围**，不要把每一步拆成
新的设计申请；每个写操作仍在现场门禁失败时停止：

1. 允许从 f52 创建一个实际代码提交/PR，其 Git tree 必须精确等于
   `e0fde3d1aa0bc4135a346b16858baabe00ef0771`；Fred 独立复审并要求标准 CI 全绿。
   tree 变化则原授权失效。
2. 正式 CI 从原 Dockerfile 重建 API/Worker linux/amd64，并从同一 actual commit
   生成 Store/HQ/Mini Program 制品；记录 manifest/config/archive digest，统一绑定
   release manifest。禁止把本地偏差归档直接发布。
3. Fred 复审双店初始化器精确 SHA
   `6022019067d685f8715b4668a3a1ed39cc8062db5a1727f46b8c15b8aff1ed8d`；
   Owner 指定审计 actor UUID、东/南模拟 Store UUID、两个新登录名、批准评论、UAT
   时限及回收时限，授权一次 PROVISION、受限双店 UAT、一次 RETIRE。密码由 Owner
   现场注入，不写入评论。
4. 生产 Owner 授权最小 Caddy/TLS 修复及生产环境只读/恢复门禁；随后才授权精确制品
   部署和生产 smoke。不得复用 Staging DB/Redis/Secrets/BOS 命名空间。
5. 迁移 Owner 确认东门正式 Store ID/code、385 行元数据处理和 982 本冻结数量，
   授权一次 #34 preview/independent approval/execute/reconciliation；6 本零价和 152 本
   自家出版继续排除。南门及未来门店使用正常 opening-stock，不走美萍迁移。
6. 微信管理员在生产 TLS 和生产 API PASS 后，绑定合法 AppID，核验 request/media
   domains、隐私/定位、类目/备案、审核账号，完成 exact-candidate 真机验收、上传、
   审核，并由 Owner 明确全量或灰度发布。

## Next Step

由 Fred 对本综合交接进行一次集中复审并由 Owner 给出上述统一精确授权。在此之前：
保持生产 NO-GO、`STAGING_READY=false`，不执行权限初始化、部署、正式数据切换或
微信上传。授权后按 1→6 顺序连续推进；任一现场门禁失败即停止，不把局部成功报告
为整体上线成功。
