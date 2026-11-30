# 小海童话 V1：交付核对与上线审批材料（2026-11-30）

**状态：工程已具备部分首发能力，但截至本次核对为 `NO-GO`。** 本材料是基于代码、CI 和既有现场回执的验收归并，不是新的需求清单，不构成部署、迁移或真实业务写入授权。

## 期限与冻结范围

- 工程交付截止：**2026-12-17**；正式上线目标：**2026-12-24**，满足全部门禁可提前。
- 首发：现有微信小程序展示/阅读、商品和门店/库存只读查询、Store/HQ 商品日常管理及已有内容读取。商品共享主档、各店独立售价；新增商品默认 DRAFT。
- 暂缓对外：在线下单/支付/退款、租借新预约与交易履约、食品销售/结算与真实库存批次写入、付费 AI 创作及未经审核的操作入口。**保留代码，正式版服务端禁写；Staging 隔离 UAT 不等于真实经营授权。**
- 不采购新服务器、不增加运营费用、不扩大产品范围；现有 SWAS 单环境受控切换为候选方向，必须另行批准。

## 精确代码与已验收事实

| 项目 | 版本/证据 | 结论与边界 |
| --- | --- | --- |
| Canonical `main` | `c4a1769dc70a381bf2b09ab0b9d14790f0c2362e` | #251、#252、#253 已合并；[main CI 46348215263](https://github.com/Fredilly/Xiaohai/actions/runs/46348215263) SUCCESS；[不可变 Store/HQ 构建 46348566283](https://github.com/Fredilly/Xiaohai/actions/runs/46348566283) SUCCESS；[Staging deploy 46348566295](https://github.com/Fredilly/Xiaohai/actions/runs/46348566295) SKIPPED。**无新版 Staging API/DB 部署证据。** |
| `codex/local-release-integration` | `4edca3f9333c77f7cb185e7a62ba3de56c52ab96`（核对时） | #250 生产交易、金融、履约与 AI 创建禁写已合并此分支；含食品后续 0044–0049 迁移，**禁止整支发布或覆盖 main**。 [CI 46336235879](https://github.com/Fredilly/Xiaohai/actions/runs/46336235879) SUCCESS。 |
| 首发数据库代码 | [#252](https://github.com/Fredilly/Xiaohai/pull/252) | 0042→0043 必须按 journal 顺序；独立 PostgreSQL 的升级/恢复及双店售价测试 PASS，**未证明已在 Staging/生产数据库执行**。不随首发带入 0044–0049。 |
| 首发商品业务代码 | [#253](https://github.com/Fredilly/Xiaohai/pull/253) | Store/HQ 草稿商品、SKU、独立门店价、图片上传/相册、门店选价与订单快照的代码/CI 已验收；不等于实拍 BOS 图片或真实跨店运营验收。 |
| Staging Store/HQ 旧缺陷 | [#251](https://github.com/Fredilly/Xiaohai/pull/251)，[#116 现场回执](https://github.com/Fredilly/Xiaohai/issues/116#issuecomment-7255855205) | 运行站点版本 `4fa4573`、无权限路由提示 PASS（Mac 操作员证据）；不得因新版 main Web 产物构建成功就认定已部署新商品 UI。 |

## 首发发布差异：必须在发布构建前收口

1. **小程序正式环境 API 地址不一致。** `main@c4a1769` 的 `apps/miniapp/config.ts` 在 `release` 下仍指向 `https://api.example.invalid`；集成分支为业主已选定的 `https://api.pamboo.asia`。生产域名实际 TLS、微信白名单与 API 就绪仍需现场验收；不得通过改回 Staging 来假装生产可用。
2. **正式版客户端冻结不完整。** 主干已有 #253 带入的 API 生产禁写注册和用例，但 #250 的小程序 AI 入口/创建深链保护，以及 Store/HQ 金融/履约按钮的正式版隐藏逻辑主要在集成分支。必须基于**最新 main**提取并审核精确前端差异，确认生产 API `onRequest` 禁写与界面行为一致。
3. **不允许整支合并或机械覆盖。** 两支自 `748f8c4` 分叉；本次比较时集成分支相对 main **ahead 272 / behind 9**。小程序商品、购物车、结算等与 #253 有重叠变更，直接应用 #250 批量补丁存在三方冲突；不能用旧界面覆盖已审核的跨店定价/图片链路。
4. **DB 与运行时身份尚未合一。** `main` 含 0042/0043，但既有 Staging 逻辑恢复证据仍是 **40 条已应用迁移**；部署工作流跳过。必须凭当前只读 journal 验证真实版本，按独立审批窗口执行迁移后再以新版 API/Web 做真实 UAT。

## 验收矩阵（拒绝将 CI 自动标记为现场 PASS）

| 交付/门禁 | 当前状态 | 尚缺的决定性证据 |
| --- | --- | --- |
| Store/HQ 旧版登录、权限拒绝、只读目录/订单 | **PASS（既有操作员回执）** | 不重复做已通过的 `#/catalog`、`#/orders` 场景；新版本发布后只复测受影响流程 |
| 首发商品、双店独立价格、SKU、草稿、审计 | **代码/CI PASS；Staging UAT PENDING** | 最新受控版本，两个真实 TEST/UAT 门店隔离角色及浏览器读写验收；不得修改真实商品和库存 |
| 主图/详情图与微信 iOS/Android | **代码 PASS；现场 NOT VERIFIED** | 受控 BOS 配置、可访问 HTTPS/微信域名、来源及权限负例、真实图加载及失败回退 |
| 微信登录、商城/门店/库存/已有内容、弱网 | **部分既有验收；最新发布版 NOT VERIFIED** | 最新 SHA 的 DevTools + iOS/Android 签收，复用已有证据，不重放旧场景 |
| 生产禁写（交易、食品、退款、租借、付费 AI） | **代码级部分 PASS；发布版未闭环** | main 客户端冻结差异审核、生产配置负例、精确构建和不误开执行开关的验收 |
| Staging 0042→0043 迁移和三端联调 | **隔离 PG PASS；共享 Staging NOT EXECUTED** | 库身份/锁窗口/恢复备份/签字、逐店价格及库存不变对账、独立操作授权 |
| 零增购生产单环境切换 | **NO-GO** | SWAS 当前容量、备份/整机恢复、生产 DB/Redis/密钥/网络隔离、不可变统一镜像、人工维护窗口和回滚演练 |
| 微信正式提交与公开放量 | **NO-GO** | 前项全部绿灯、资质/隐私/域名和真机凭证、项目负责人最终 GO |

## 提交负责人审批的单一签核单

**审核对象：** [#245 生产门禁](https://github.com/Fredilly/Xiaohai/issues/245)；业务验收继续依托 [#116](https://github.com/Fredilly/Xiaohai/issues/116) / [#208](https://github.com/Fredilly/Xiaohai/issues/208)，不另起平行需求。

1. Fred 对**最新 main 的首发冻结整合**进行独立代码审核，明确不可变 release SHA / API、Web、Miniapp 同源版本；不直接推送 main、不批量合入未审食品代码。
2. Staging 数据库 0042/0043：在备份、实际隔离恢复、锁/回退、前后价格/库存校验及准确环境身份证据齐全时，另行签署**一次性操作授权**；当前没有该授权，保持 STOP。
3. #116 三端 UAT 与 #245 主机/恢复/零增购冷切换门禁完成后，由负责人书面签核具体维护窗口、影响的 Staging 服务、精确镜像 digest、回滚负责人和停止条件。未签核前**不部署生产、不迁移、不切 DNS、不改密钥、不触及真实库存/资金**。
4. 最终 GO/NO-GO 由项目负责人及相应环境/数据负责人据实际验收作出；本材料当前申请的是**精确整合与验收审核**，不申请即刻上线执行。

**结论：** 代码合并与 CI 已有实质进展，距离 12 月 17 日交付仍有可明确定位的版本整合和运行验收缺口；12 月 24 日是目标而非当前获准的生产发布日期。遇到缺失授权/现场证据必须停止，禁止通过开放延期功能或增加云成本换取表面 PASS。
