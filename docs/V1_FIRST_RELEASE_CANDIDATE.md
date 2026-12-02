# V1 首发交付候选 / First-release candidate

状态：实际代码 patch 已生成并完成离线组合验收，等待 Fred 独立安全审核。未部署、未操作共享数据库。

## 精确身份

- 基线：`f52b306bb74bd7b91f38eb08b6cdc613bb2d518b`（远端 `main`）。
- 来源：`8a19f5105b03c994b7617a9c5ffa62ec87b3cf84`（远端 `codex/local-release-integration`）。
- 实际候选 patch：`docs/release-candidates/v1-f52-business-candidate.patch`。
- patch SHA-256：`7f1c5cc4bb2426d814168107f027666c4db2170aaee94c1e030073a22bc84492`。
- 规模：58 个文件，5257 行新增，224 行删除。

候选不是 integration 分支整体 diff。它是在 detached `f52` worktree 中按业务边界组合后的实际代码差异，并已在第二个干净 `f52` worktree 通过 `git apply --check`。

## 纳入范围

- 总部员工、角色、权限、门店组织管理闭环。
- 服务端授权上限、自我提权防护、Role/Scope 乐观并发控制、事务锁和审计。
- 门店首次库存建档、幂等重试、库存操作入口、美萍只读预检。
- HQ/门店商品编辑并发保护。
- 非图书商品的门店价格与库存公开读取，以及小程序商品、商城、门店详情展示和安全图片降级。
- 与上述运行代码对应的 Contracts、API、Web、小程序测试。

## 明确排除

- integration 的整个分支历史和发布/恢复工具。
- 食品 `0044`–`0049` 迁移及食品锁、批次、物流、预留、结算和操作界面。
- 支付、租借执行、佣金提现和 AI 新生成等暂缓写能力。
- 生产/Staging 配置、密钥、私有 AppID 和验收证据。

## 数据库结论

`f52` 的 migration journal 已包含：

- `0041_character_reference_import_provider`
- `0042_food_batch_ledger_foundation`
- `0043_store_sku_independent_prices`

本候选不新增、不重新编号、不生成也不执行任何迁移。此前关于把独立售价重新编号为 0042 的结论已撤销。候选 patch 不包含 `packages/db/migrations` 或 schema 文件。

## 组合验收

- `git apply --check`：PASS（干净 `f52` worktree）。
- Contracts 定向测试：16/16 PASS。
- API 定向测试：25/25 PASS。
- Admin Web 定向测试：30/30 PASS。
- Store Web 定向测试：31/31 PASS。
- Mini Program 定向测试：68/68 PASS。
- Contracts、API、Admin Web、Store Web、Mini Program typecheck：PASS。
- Contracts、API、Admin Web、Store Web、Mini Program lint：PASS。
- Contracts、API、Admin Web、Store Web production build 及 Mini Program 结构检查：PASS。
- `git diff --check`：PASS。

## 审核边界

Fred 只需审核精确 patch 及其 SHA，不应审核或发布整个 integration 分支。合入、CI、共享环境验收和发布仍需后续独立批准。
