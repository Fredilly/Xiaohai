# V1 首发交付候选 / First-release candidate R2

状态：已集中修复 Fred 在 #208 评论 `7338534324` 提出的全部 P1/P2，并对应用到精确 f52 的实际源码候选完成隔离 PostgreSQL、浏览器交互和完整相关包回归。等待 Fred 集中复审；未部署、未操作共享数据库。

## 精确身份

- 基线：`f52b306bb74bd7b91f38eb08b6cdc613bb2d518b`（远端 `main`）。
- 被复审候选来源：`1b58735c507d0c6b6f897d3e2af43d43f99c3994`。
- 修订候选 patch：`docs/release-candidates/v1-f52-business-candidate-r2.patch`。
- patch SHA-256：`b68f9648394d2a9d7befd05077fb05ff7e9770de72eab3dfde07e9542d9aa459`。
- 规模：62 个文件，5726 行新增，270 行删除。
- 已在第二个干净 f52 worktree 中实际应用并核对相同文件数和行数。

候选不是 integration 分支整体 diff。它是在 detached f52 worktree 中组合并实际执行测试的源码树直接导出的精确差异。

## P1/P2 修复

- 首次库存建档以事务内持久操作记录统一处理零库存和正库存；同键并发重放返回同一结果，操作者、门店、SKU、数量、原因或操作键不一致均冲突，流水和审计不重复。
- 普通库存建档在写入前检查权威食品批次标记；食品管控 SKU 的零库存和正库存建档均失败关闭，普通商品保持可用。
- 所有 Staff/RBAC 写操作取得统一事务锁后，重新读取并验证操作者仍启用、仍有 GLOBAL Scope、仍有 `staff.manage`，再执行授权上限和目标写入。
- HQ 门店商品编辑在保存期间禁用关闭、Escape、遮罩关闭及切店；每次编辑具有独立身份，旧完成回调不能关闭新的编辑器。

## 纳入范围

- 总部员工、角色、权限、门店组织管理闭环。
- 服务端授权上限、自我提权防护、Role/Scope 乐观并发控制、事务锁和审计。
- 门店首次库存建档、幂等重试、库存操作入口、美萍只读预检。
- HQ/门店商品编辑并发保护。
- 非图书商品的门店价格与库存公开读取，以及小程序商品、商城、门店详情展示和安全图片降级。
- 与上述运行代码对应的 Contracts、API、Web、小程序及浏览器交互测试。

## 明确排除

- integration 的整个分支历史和发布/恢复工具。
- 食品 `0044`–`0049` 迁移及食品批次写入、物流、预留、结算和操作界面。
- 支付、租借执行、佣金提现和 AI 新生成等暂缓写能力。
- 生产/Staging 配置、密钥、私有 AppID 和验收证据。

## 数据库结论

f52 的 migration journal 已包含 `0041`、`0042`、`0043`。本候选不新增、不重新编号、不生成也不执行迁移；patch 不包含 migration 或 schema 文件。

## 实际候选验收

- 干净 f52 `git apply --check` 及实际重放：PASS。
- `git diff --check`：PASS。
- Contracts：75/75 PASS。
- API 非集成：281/281 PASS。
- Admin Web：106/106 PASS。
- Store Web：93/93 PASS。
- Mini Program：238/238 PASS。
- 隔离 PostgreSQL 相关集成：24/24 PASS；`DATABASE_URL` 与 `TEST_DATABASE_URL` 相同，容器端口仅绑定 `127.0.0.1`，退出后容器已删除。
- Playwright 真实浏览器交互：2/2 PASS，其中 HQ 保存生命周期回归 1/1 PASS。
- API/HQ typecheck、lint、production build：PASS。
- 其余候选包既有 typecheck、lint、build 与 Mini Program 结构检查保持 PASS；本轮未改动其运行代码，仅修正两个使用 `.invalid` 的正向图片测试夹具并重跑 Mini Program 全套。
- 补丁敏感信息扫描：PASS。

## 审核边界

Fred 应审核 R2 patch 及其 SHA，不应审核或发布整个 integration 分支。`STAGING_READY=false`，生产仍为 NO-GO；合入、共享环境验收和发布仍需后续独立批准。
