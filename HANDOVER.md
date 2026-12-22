# 小海童话 2.0 — 项目交接 / Project handover

- 日期：2026-12-22（中国时间）
- 仓库：[Fredilly/Xiaohai](https://github.com/Fredilly/Xiaohai)
- 交接方：`lixia67`（林静）；拟接收方：`Fredilly`
- 状态：**交接文档已整理，待本地资料/平台权限核对及接收方确认；未宣布交接完成。**
- 范围：小程序、HQ/Store Web、API/Worker、数据库、媒体、发布与运维。依据 12 月 22 日沟通，后续开发、完善和上线由 Fred 接手，林静按需提供资料及协助；具体工作移交以双方确认记录为准。

## 1. 证据与代码基线

本文件以 GitHub 2026-12-22 读取结果为准；历史现场回执引用原始 Issue，不冒充本次 SSH、数据库、真机或权限实测。

| 项目 | 状态及证据 |
| --- | --- |
| `main` | [528d89afeae2f64fd3931d85f8c4889ed97d3d0a](https://github.com/Fredilly/Xiaohai/commit/528d89afeae2f64fd3931d85f8c4889ed97d3d0a)，合并 #268：Web 401、库存错误状态等稳定性修复；[main CI](https://github.com/Fredilly/Xiaohai/actions/runs/49767334227) 成功。代码合并不代表部署。 |
| 当前开发 PR | [#269](https://github.com/Fredilly/Xiaohai/pull/269)，`codex/b2-product-management` → `main`，HEAD `af58a37a57e6b3db83fa749c6f58b153e3efe5ca`，OPEN，未合并，无正式 review APPROVED 记录。 |
| #269 检查 | [CI](https://github.com/Fredilly/Xiaohai/actions/runs/50773260290) 和 [Staging Store + HQ Web candidate](https://github.com/Fredilly/Xiaohai/actions/runs/50773260483) 均 SUCCESS（精确 HEAD）。[修复回执](https://github.com/Fredilly/Xiaohai/pull/269#issuecomment-7908101754)：ISBN A/B/A 请求身份、旧响应与重复标识、商品类型切换状态修复；本地专门 gate 检查 4/4 PASS；完整本地 Vitest 和浏览器 E2E 未独立执行。 |
| Git 权限 | 当前 GitHub 查询显示 Fredilly 为仓库所有者，协作者权限 admin；交接方连接权限 pull/push/triage，无 admin/maintain。其他平台权限见第 6 节。 |
| 本地工作区 | **PENDING**：GitHub 无法读取 Mac 工作树、未跟踪文件、未推送提交、个人配置及私有验收证据。不得将远端可见性等同于无本地修改。 |
| 历史候选 | `codex/local-release-integration` 等多条历史分支仍存在；不应整支合并或清理。历史 PR/Issue 保留作为证据；如发现确有未推送工作，单独按当前基线核对。 |

`README.md` 的“仅 M1”是早期范围说明，不能作为当前完成状态；实际源码、PR、验收记录及后续 owner 决策优先用于状态核实，产品和技术规则仍依仓库权威文档。

## 2. 项目架构与已交付成果

技术栈：TypeScript，原生微信小程序，React/Vite，Fastify/Zod，PostgreSQL 17 + Drizzle，Redis 7.4，pnpm 11/Turborepo，Vitest/Playwright，Docker/Compose + Caddy。消费者与员工身份分离，服务端 RBAC + Data Scope，库存事务及审计，AI Provider/Worker 异步流程。

| 模块/入口 | 当前成果与限制 |
| --- | --- |
| `apps/miniapp/` | Git 中有首页、胖竹全球/门店、个人中心、目录/图书搜索、商品详情、购物车/地址/订单、租借、故事/绘本/动画等页面。（见 `app.json`）。浏览版 2.0.2 审核通过待发布；页面存在不代表完整业务可用。 |
| `apps/admin-web/` | HQ 商品、员工/权限、门店、库存、租借、履约、支付/财务、美萍等工作台已有代码；#268 已合并；#269 为商品工作台迭代，仍需审核。 |
| `apps/store-web/` | 门店授权范围内商品、库存、履约、租借等工作台已有代码；#268 已合并；双端对等经营功能仍需继续实现/验收。 |
| `apps/api/`、`apps/worker/`、`packages/` | API、认证/授权、业务接口、后台任务及共享契约、数据库迁移已有实现和自动化测试；具体覆盖见 [商业运营验收矩阵](docs/COMMERCE_OPERATIONS_ACCEPTANCE_MATRIX.md)。不把代码证据等同于线上交易通过。 |
| 商品与库存 | #208 的限定 Staging 三端功能验收已获批准关闭：[最终验收决定](https://github.com/Fredilly/Xiaohai/issues/208#issuecomment-7513836093)。基线 `770bd58d256477088e9fad46eaa945994b7e7811`：独立门店价、库存、草稿隔离、跨店 403、临时账号停用/撤权均通过；私有材料经当时审核核对，原 shell exit code 未捕获，接受该证据限制。新版候选 `0bb4c5f58abeb7d4e32a3e830583661039ae4c67` 不同于实测版本，不能继承生产通过结论。 |
| 美萍 | 仅导入图书主数据与当前库存；最终切换见 #34，尚未验收完成。已有导入、审核与门店价格规则，迁移不可未经批准重跑；[门店独立售价迁移说明](docs/STORE_PRICE_MIGRATION_RUNBOOK.md)。 |

入口文档：[AGENTS.md](AGENTS.md)、[PRD](docs/PRD_V3.2.md)、[架构](docs/SYSTEM_ARCHITECTURE.md)、[数据库](docs/DATABASE_DESIGN.md)、[任务](docs/DEVELOPMENT_TASKS.md)、[协作](docs/COLLABORATION.md)、[微信工具](docs/WECHAT_DEVTOOLS.md)。商品补充需求来源：#208、#245 最新 GO 和交接方持有的 PRODUCT_OPERATIONS_V1_REQUIREMENTS.md（待核对并提交不含私密信息的正式版；当前 main 的 docs/ 下未读取到该文件）。

## 3. 未完成事项与建议接手顺序

**开发 GO 与上线 NO-GO 分开。** [2026-12-21 Fred 决策](https://github.com/Fredilly/Xiaohai/issues/245#issuecomment-7899051412) 已解除网站开发暂停，无需等待小程序上线。以下是已有工作，不是新功能提案。

1. **#269**：以当前 HEAD 完成独立真人 review，确认权限、ISBN 重复与过期响应、版本冲突、库存只读。保留 PR；CI 绿不是人审批准。若合并会触发生产部署，则暂缓合并。 
2. **商品图片**：ACTIVE 商品封面上传（现有存储/权限、版本、审计、校验、冲突及清理）；目前 #269 仍 DRAFT-only。
3. **旧书 ISBN**：为既有图书做明确的 ISBN/条码关联，不能自动合并或重复创建。#269 PR 描述记录 924 本导入书需关联；最终数量、匹配结果须用授权环境只读核对，不当作本次独立数据库结果。
4. **分类及仅元数据 Excel 导入**：#269 明确未实现；遵守草稿默认状态、去重、校验、权限与审计，禁止将 Excel 导入变成库存或交易写入；需要 schema 时单独审核迁移。
5. **HQ/Store 同等经营能力**：逐页面对齐、保留总部独有的账号角色授权管理与门店数据范围；现有 React/CSS，不新增依赖或费用。一任务一 PR、测试、截图、关联 Issue。
6. **发布与最终验收**：以 #245、#116、#33、#32、#34、#35 为总控，不重做已接受 UAT；只补真实缺口。支付/食品/预约/真实库存状态遵守第 4 节限制。
7. 其他 open Issue 按实际业务优先级验收，见第 7 节，避免支线开发或重复测试。

## 4. 小程序与上线控制

| 项目 | 交接状态 |
| --- | --- |
| 1.0.0 | 据 [#245 现有清单](https://github.com/Fredilly/Xiaohai/issues/245#issuecomment-7793095991)，仍为线上版；此次未重新登录平台确认实时状态。 |
| 2.0.2 | 微信审核通过待发布（2026-12-17 16:30:51 提审）；隐私指引、定位接口 `wx.getLocation`、关闭自动发布均经 Fred 接受。安卓 Wi-Fi 登录问题已按原版补录/重新提审处理；已有材料不重复采集。 |
| 公开发布 | **HOLD / NO-GO**，见 [Fred 12 月 21 日决定](https://github.com/Fredilly/Xiaohai/issues/245#issuecomment-7886887420)。必须在 #245 获得单独明确 GO；不要点击发布、重新提审或重打包。 |
| 回退 | 林静报告拥有回退权限，回退入口已有证据；发布后 1.0.0 是否可作为实际可选目标尚未独立核实。禁止执行回退演练。接收方需确认自身操作权限。 |
| API 故障自动告警 | 联系人据报告为刘老师（#245 最新决策），实际短信/邮件送达仍 UNVERIFIED。若未确认过，只向实际收件人核实一次大致时间和渠道；无法确认则记录，不制造故障、不重复追查。配置存在不等于送达。 |
| 发布当天 | Fred 确认发布 GO 后指定操作员和普通用户快速检查责任人（目录、图书详情）。发布与生产环境变更须单独授权。 |
| 交易边界 | 销售、支付/退款、预约、食品交易及真实库存变更继续关闭/禁止，具体状态以 #245 门禁和运行环境核验为准。 |

## 5. 开发、部署及恢复流程

### 本地开发（可复现入口）

使用隔离开发环境、测试账号和测试数据；Node 22 或 24 LTS，仓库 `package.json` 固定 pnpm 11.19.0。下列命令仅供接收方在**新建或明确隔离的本地环境**执行，不是本轮已经执行的结果：

```bash
git clone https://github.com/Fredilly/Xiaohai.git
cd Xiaohai
git switch main
git pull --ff-only origin main
pnpm install
# Only on a new local checkout; preserve any existing .env
test -e .env || cp .env.example .env
docker compose up -d postgres redis
# Confirm local disposable DATABASE_URL / Redis and mock providers first
pnpm --filter @xiaohai/db db:migrate
pnpm check
pnpm test:integration
pnpm test:e2e
```

如需本地运行，按 README 使用 `pnpm --filter @xiaohai/api dev`、`pnpm --filter @xiaohai/worker dev`、`pnpm --filter @xiaohai/admin-web dev`、`pnpm --filter @xiaohai/store-web dev`；也有根目录 `pnpm dev` / `pnpm dev:local`。请先确认所有环境变量只指向本地/授权测试服务，不执行真实付费 Provider benchmark。微信开发者工具打开 `apps/miniapp/`，真实配置通过私有配置机制，参见 [微信开发者工具协作文档](docs/WECHAT_DEVTOOLS.md)。

### Staging / 生产

- Staging 既有 Compose：[`deploy/staging.compose.yml`](deploy/staging.compose.yml)，API/Worker、PostgreSQL、Redis、Caddy 与持久数据卷。
- API/Worker 工作流：[`staging-deploy.yml`](.github/workflows/staging-deploy.yml)（main CI 成功、`STAGING_READY=true` 等才具备资格，实际部署差异检测）；[`staging-remote-deploy.sh`](scripts/staging-remote-deploy.sh)（精确 SHA、容量预检、受控部署；不迁移、不 seed、不清理）。
- Web：沿用现有 main 成功 CI 后不可变 Store/HQ 静态产物，按 #116 的精确审批、锁、产物校验、release marker/current/metadata 一致性检查、回滚资产与 [staging-web-verify.sh](scripts/staging-web-verify.sh) 验证。#251 历史发布证明见 [11 月 29 日回执](https://github.com/Fredilly/Xiaohai/issues/116#issuecomment-7255855205)，后续 #208 UAT 另有明确版本；均不当作本次实时部署 SHA。
- Staging 历史 Docker 容量事件与 Phase C/D 精确清理已按各次授权完成，不重复执行。详见 [#195](https://github.com/Fredilly/Xiaohai/issues/195)、[保留策略](docs/STAGING_DOCKER_RETENTION.md)、[恢复手册](docs/STAGING_195_RETENTION_RECOVERY_RUNBOOK.md)、[双人审核收口](https://github.com/Fredilly/Xiaohai/issues/219#issuecomment-6873762712)。持续清理仍需要新授权，不能复用已消耗授权；`STAGING_READY=false`、`STAGING_RETENTION_EXECUTION_ENABLED=false` 是保留的控制要求，本次未独立读取实时变量。
- 生产已部署的 API/Worker/Web、独立配置等按 #245 原有回执记录，实际服务器路径、当前镜像 SHA、Web marker、容量/备份、域名、恢复访问权限，**待接收方私下核对现有清单/操作日志**。本轮无现场 SSH，不宣称实时健康，不复制生产主机入口或内部配置到公开仓库。
- 生产上线不等于 Git merge。部署前：明确环境与单次授权、准确 SHA/镜像、隔离配置、容量/锁、备份与恢复、回滚资产、权限，失败即停止。批准后才按现有 runbook 执行；验证 `/health`、`/ready`、Web、必要只读业务，记录证据与版本。异常按既有回滚手册和授权处理。禁止 `docker system prune`、`down -v`、删除持久卷/数据库/备份、盲目更新镜像或生产迁移。

## 6. 账号、权限及资料移交（不包含秘密）

本仓库为 public。密码、私钥、Token、真实 AppID、支付密钥、运行态环境文件、主机登录资料、个人身份信息、原始订单/会员/库存、私密证据均不得写入本文件、PR 或 Issue。使用组织批准的安全渠道和独立账号授权；仅回填“已验证/待确认”，不要共享个人密码或将密钥粘贴到聊天。

| 平台 / 资源 | 用途 | 当前核对与接收方动作 |
| --- | --- | --- |
| GitHub / Actions / GHCR | 源码、CI、镜像、Environment/Secrets/Variables、Review | Fred 仓库 admin 已核实；需凭本人身份确认可读取 Actions/产物、受保护环境与 GHCR 部署权限（不导出 secret）。 |
| 微信公众平台 / 微信开发者工具 | 小程序 AppID、隐私/定位、上传、审核、发布/回退、域名 | 林静曾操作提审；Fred 自身开发、管理/发布回退权限待私下确认；使用平台正式成员授权，勿提交真实 AppID 或个人配置。 |
| 阿里云 ECS / RAM / 云监控 / DNS / 备份 | API/Worker/Web、部署、站点告警、域名和恢复 | 接收方主机/Workbench/SSH、RAM、监控接收、DNS 与恢复访问待核对；确认 Staging/Production 独立身份和边界。 |
| PostgreSQL / Redis | 业务数据、缓存/队列/会话 | 环境独立、受限账号、备份与恢复权限待核对；不导出生产数据或凭据。 |
| 百度 BOS | 现有图片、媒体、私有对象/签名访问 | 确认所属账号及最小权限、环境隔离，勿公开私钥、私有文件或用户作品。 |
| 阿里云百炼 / AI Provider | 文本、绘本/动画等生成 | 接收方确认实际启用模型、额度、密钥存放、限流和支付权限；沿用 mock 测试，不新增费用或运行真实生成。历史记录 #78/#111。 |
| 微信支付/外部业务服务 | 支付退款、对账、后续交易及其他服务 | 实际商户/第三方配置和负责人待核实。保持关闭；不转移商户私钥、不作真实交易。 |
| 本地交付资料 | 未提交代码、脱敏截图、UAT 原始材料、导入映射、操作回执 | 交接方只读盘点后：代码按正常 PR，公开仓库只放经脱敏且有权限公开的材料；其他资料私下交付。原始私密验收档案应继续保管。 |

## 7. Open Issues 交接索引

2026-12-22 GitHub open 查询返回以下 19 条 Issue。关闭、复测、重新部署均不是交接文档操作；历史编号如 #208 已关闭勿当作未完全部范围。

| Issue | 内容与接手时注意 |
| --- | --- |
| [#245](https://github.com/Fredilly/Xiaohai/issues/245) | 生产容量/恢复、发布清单；Web GO / Miniapp NO-GO，以最新决策为准。 |
| [#116](https://github.com/Fredilly/Xiaohai/issues/116) | 发布收尾总控；#251 历史 Web 权限路由与 metadata 漂移按回执解决，不代表全部验收。 |
| [#195](https://github.com/Fredilly/Xiaohai/issues/195)、[#219](https://github.com/Fredilly/Xiaohai/issues/219) | 历史限定清理已完成、审核规则代码已合并；持续清理未启用，关闭由 Fred 决定。 |
| [#203](https://github.com/Fredilly/Xiaohai/issues/203) | #204/#223 已合并；待下一必要 rollout 验证后端差异/纯 UI skip，以及常规合并时核实自动删分支；不单独重跑。 |
| [#191](https://github.com/Fredilly/Xiaohai/issues/191)、[#192](https://github.com/Fredilly/Xiaohai/issues/192)、[#193](https://github.com/Fredilly/Xiaohai/issues/193) | 待发货/收货、评价与退款售后语义待明确。 |
| [#128](https://github.com/Fredilly/Xiaohai/issues/128)、[#130](https://github.com/Fredilly/Xiaohai/issues/130)、[#113](https://github.com/Fredilly/Xiaohai/issues/113) | 小程序整体视觉、绘本风、可访问性验收；不扩大冻结范围。 |
| [#111](https://github.com/Fredilly/Xiaohai/issues/111)、[#112](https://github.com/Fredilly/Xiaohai/issues/112)、[#78](https://github.com/Fredilly/Xiaohai/issues/78) | AI 角色/图像质量、绘本完整预览/导出验收、Provider 基线；涉及模型费用需单独批准。 |
| [#70](https://github.com/Fredilly/Xiaohai/issues/70) | BOS 媒体迁移与真机/弱网加载验证。 |
| [#32](https://github.com/Fredilly/Xiaohai/issues/32) | 体验版综合验收；模拟器/限定安卓回执不替代全部 iOS/Android、弱网、换号与交易测试。 |
| [#33](https://github.com/Fredilly/Xiaohai/issues/33)、[#34](https://github.com/Fredilly/Xiaohai/issues/34)、[#35](https://github.com/Fredilly/Xiaohai/issues/35) | 上线准备、美萍最终切换、正式审核发布；未完成完整验收。 |

## 8. 交接清单与接收确认

- [x] GitHub main / #269 HEAD、状态及已有 CI 核对。
- [x] 当前发布门禁、网站开发授权、未完成事项及历史证据索引整理。
- [x] Fred 的 GitHub 仓库管理员权限核对。
- [ ] 林静：核对本机 Git status/本地分支未推送提交、未跟踪但需要移交的业务代码和脱敏资料；必要时走独立 PR 或安全私下交付，明确哪些是无需提交的缓存或私有配置。
- [ ] Fred 与林静：确认接收方第三方平台及服务器、数据库、备份、监控、部署/发布所需的独立账号权限；如需组织管理员授予，记录由谁办理。仅记录权限结果，不记录密钥。
- [ ] Fred：核实私有运维信息和原始资料接收情况，确认 #269 与剩余 Issue 后续安排。
- [ ] 双方：在本交接 PR 或双方认可的记录中确认移交完成日期、未完成检查、后续负责人；如某项暂无法核实，明确限制和接手方，不假设已通过。

**本轮变更仅交接文档。** 不修改业务代码、schema、环境变量、线上数据、权限或部署，不合并其他 PR、不执行发布/清理，不新增费用；无新现场测试，CI 引用为已有 GitHub 结果。交接文档提交不是交接确认，也不是生产上线授权。

> 接收确认建议：已收到本交接文档及另行移交的非公开资料；已核对/明确列出仍缺少的访问权限与本地资料，确认后续开发、发布审批、部署及维护负责人，并在本 PR 留存确认记录。
