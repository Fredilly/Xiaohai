# Xiaohai V1 final-delivery readiness / 小海童话 V1 最终交付就绪度

Updated: 2026-12-03 (Asia/Shanghai)

This document consolidates only the remaining work that does not depend on the
#208 Staff bootstrap approval. It does not authorize a merge, deployment,
database write, migration, Mini Program upload, paid operation, or production
change. Fred's independent security review and UI design remain separate.

## 1. Exact first-release candidate

| Identity | Exact value |
| --- | --- |
| Base | `f52b306bb74bd7b91f38eb08b6cdc613bb2d518b` |
| R2 delivery/document commit | `a65359dfc29007230032ea86e6a492509746adb1` |
| Actual-code patch | `docs/release-candidates/v1-f52-business-candidate-r2.patch` |
| Patch SHA-256 | `b68f9648394d2a9d7befd05077fb05ff7e9770de72eab3dfde07e9542d9aa459` |
| Exact applied Git tree | `e0fde3d1aa0bc4135a346b16858baabe00ef0771` |
| Diff | 62 files, +5726 / -270 |
| pnpm lock SHA-256 | `47370f7d63cb7d7e60b1d31ba2015e61ab41b9893eb9abb0d6b3c7f0f9023474` |
| Mini Program config SHA-256 | `161fc4824e3a473dbb13a29fd70f39d722aa12c8ce51e5ad6f18e85f78acee47` |
| Mini Program app.json SHA-256 | `b5491bb13fc3ed9e913127effd889fe36f2f34c484e6c546c21b8ae2a2d7712f` |
| Database/schema delta | None; 0041-0043 unchanged; 0044-0049 excluded |

The Git tree above was produced by applying the pinned R2 patch to the exact
f52 base in a detached worktree. It is the review/build input. The rest of the
integration branch is not part of the candidate.

## 2. Issue reconciliation

| Issue | Completed and excluded from repeat work | Remaining release gate |
| --- | --- | --- |
| #32 | Development/trial upload, corrected launch path, extensive DevTools simulator flows and f52 business read-only evidence exist. | Exact R2 release candidate on representative iOS and Android, normal/weak/offline recovery, production-domain operation, privacy/location behavior, and final upload evidence remain unverified. |
| #33 | Candidate production mapping is no longer `api.example.invalid`; release maps to `https://api.pamboo.asia`. | Production subject/category/filing, domain allowlists, privacy declaration, customer service/content safety, isolated production data services/secrets/backups/monitoring and human sign-off remain. On 2026-12-03, DNS resolved `api.pamboo.asia` to `47.238.143.29`, but TLS negotiation returned alert 80 with no peer certificate; `/health` and `/ready` therefore could not be reached. P0 STOP for formal Mini Program release. |
| #34 | The repository contains guarded preflight, review/correction, independent approval, idempotent apply, `INITIAL_MIGRATION`, batch status and reconciliation paths. The East-store workbook is now archived by SHA, contract-converted and offline-preflighted: 924 candidates, 0 blocking rows, 385 metadata-warning rows, and source physical-count candidate 982. | The formal Store UUID/code, metadata-warning decisions, final freeze, approval, import and post-import reconciliation remain an Owner-authorized cutover. The parser's 924-row assumed quantity is not the 982-book source count. Zero-price and self-published deferred sheets remain excluded. |
| #35 | No formal release step should be inferred from Staging success. | Exact-candidate upload, WeChat review result, human release approval, full/staged publication choice, production smoke and monitoring remain. |
| #70 | Curated BOS v2 assets and fallbacks have code/simulator evidence; no credentials are in the Mini Program. | Confirm `xiaohai-prod-assets.cd.bcebos.com` in the applicable WeChat domain configuration and complete actual catalog/CMS image plus representative real-device/weak-network acceptance. Dynamic business images remain a separate data/BOS gate. |
| #116 | Old 4fa Web metadata drift and the later f52 four-component Staging activation are complete; do not repeat them. | Keep the board open only for still-open production, device, migration and final-release gates. It is not evidence of production readiness. |
| #245 | Exact f52 API, Worker, Store and HQ are running on Staging; Store recovery and cleanup passed. No more Staging executor iteration belongs to this delivery. | The issue's production-capacity/isolation/recovery objective remains open. Production host identity, capacity, isolated DB/Redis/BOS/secrets, backup/restore, monitoring and TLS are not established by the Staging receipt. |

## 3. Mini Program first-release boundary

The exact candidate maps `develop -> dev`, `trial -> staging`, and
`release -> production`. Production uses `https://api.pamboo.asia`.

### Open in the first release

- Home, Shop/catalog and product detail reads.
- Pangzhu Global, store discovery/detail, exact Store/SKU price and available
  inventory reads, including location-based discovery after consent.
- WeChat login and authenticated readback of existing orders and existing
  story, picture-book and animation works where the backend permits it.
- Existing published story, picture-book and animation browsing/playback.

### Deliberately closed or deferred

- Public transaction mutations in the `release` environment: cart mutations,
  checkout/order creation, payment/refund, rental mutations and commission
  withdrawal fail closed. They remain available only in develop/trial UAT.
- Story, picture-book and animation creation writes fail closed in `release`;
  existing works remain readable.
- Membership and other placeholder services show a real "not open" state and
  do not silently submit transactions or creation jobs.
- Food checkout and food stock writes remain server-default false. The generic
  opening-stock route must not be used to bypass that freeze.
- New self-published books and unapproved food/payment/paid-AI scope are not in
  this launch candidate.

### WeChat/platform gates still requiring an authorized human

The tracked `project.config.json` intentionally uses `touristappid`; the legal
AppID remains private local configuration and must never be committed. Before
upload/review, an authorized WeChat administrator must verify:

1. the legal AppID, subject, service categories and any required filing;
2. `https://api.pamboo.asia` as the request domain and the required BOS/media
   domains, with valid ICP/HTTPS/TLS and no DevTools domain-check bypass;
3. the Mini Program privacy guide declares location use matching
   `requiredPrivateInfos: ["getLocation"]`, and the consent flow is accepted;
4. customer-service, content-safety and reviewer test-account instructions;
5. exact code version/description, experience version, review submission,
   approval result and explicit full or staged release decision.

Official references: [release flow](https://developers.weixin.qq.com/miniprogram/dev/framework/quickstart/release.html),
[network/domain requirements](https://developers.weixin.qq.com/miniprogram/dev/framework/ability/network.html), and
[privacy agreement integration](https://developers.weixin.qq.com/miniprogram/dev/framework/user-privacy/PrivacyAuthorize.html).

## 4. Formal CI truth and artifact requirements

### Current truth

- The reported local exact-candidate checks remain valid evidence and are not
  rerun here.
- GitHub run `47018611197` for `a65359df` is **FAIL**, not formal green CI.
  It checked the integration branch/document commit and failed an inventory
  browser scenario from `tests/e2e/inventory-operations.spec.ts`; that file is
  absent from the exact f52+R2 tree. This failure is neither proof against R2
  nor acceptable CI proof for R2.
- The exact applied R2 tree has never been submitted as an actual-code GitHub
  commit/PR. Under the current no-new-PR/no-merge instruction, formal candidate
  CI is **NOT RUN / BLOCKED BY AUTHORIZATION**.

### Required formal CI on the actual-code commit

Use one commit whose tree is exactly
`e0fde3d1aa0bc4135a346b16858baabe00ef0771`, based on f52. The normal f52 PR
workflow must report success for review-scope, fast checks, migration guards,
PostgreSQL/Redis critical integration, E2E/Playwright, disposable restore drill
and merge gate. A documentation commit or whole-integration run is not a
substitute. Any rebase or correction changes the tree and requires a new pinned
identity and review.

### Release artifacts to bind after CI and approval

1. Source attestation: actual commit SHA, exact tree, base, patch SHA, lockfile
   SHA and complete changed-file manifest.
2. API and Worker: separately built linux/amd64 OCI images tagged by the actual
   commit; record immutable manifest digest, config digest and build run.
3. Store and HQ Web: immutable archives/directories built from the same commit;
   record archive SHA-256, file manifest, revision marker and asset hashes.
4. Mini Program: official DevTools/miniprogram-ci package from the same commit
   using the private legal AppID configuration; record version, package/build
   identity, uploader, upload time and review version without exposing keys.
5. One release manifest must bind all four server/Web artifacts and the Mini
   Program version to the same actual-code commit/tree. No migration artifact is
   expected for R2.

The exact f52+R2 candidate contains Staging packaging workflows but no approved
production packaging workflow. Do not treat Staging images as production
artifacts or borrow later integration-branch release tooling. Production
packaging/promotion therefore needs a separately reviewed and owner-approved
mechanism after formal candidate CI.

## 5. Store operations and migration readiness

### Store onboarding

The model is data-driven. A new store requires a unique code, region, optional
franchisee, name, country/city/timezone, address, real coordinates, optional
phone/opening hours, service labels and operational status. Server-side RBAC
derives access from the Staff identity and its Store scope.

### Catalog and independent price

- HQ owns shared product/book/SKU master data.
- An authorized Store account can create a Store-scoped draft and manage local
  Store fields within its scope.
- `store_catalog_metadata.store_price_minor` is per Store/SKU. Public catalog
  and inventory reads resolve the selected Store's price; they do not require a
  store name in code.
- Shared-field edits retain impact/version checks; local edits do not grant
  another Store's access.

### Inventory initialization

- A normal new Store uses first-stock registration for an existing SKU with
  `inventory.read + inventory.adjust`. Zero and positive opening counts are
  audited and idempotent; later changes use immutable inventory transactions.
- Food-controlled SKUs are rejected by the generic opening path while the food
  freeze is active.
- South Store and future Stores can use this path without a migration or code
  change after their role/scope and catalog associations exist.

### East Store legacy books

Meiping remains a one-time path for book master data plus current physical
inventory only. It supports source checksum/archive, preflight, review session,
corrections, separate preview/approve/execute permissions, guarded idempotent
apply, `INITIAL_MIGRATION` transactions and reconciliation. It does not import
members, historical orders, finance, rentals, suppliers or commissions.

The protected source SHA-256 is
`af1facec27dc6850650bc9c28a0ec5357c191dfbdd89d5ecd27b55a7553c2a5b`.
Because the source first sheet is a summary while the existing parser reads only
the first sheet, a protected one-sheet contract copy was produced. Its SHA-256
is `ba174e3c14f0629235440b2e1fa5eb05d8ab458838869ec08f73d355256553f8`.
Offline preflight produced 924 create candidates, 0 blocking rows, 385
metadata-warning rows and no database write. Source reconciliation is 1,004 raw
records / 1,140 books: 924 import candidates / 982 books, 6 zero-price deferred
/ 6 books, and 23 self-published deferred / 152 books. Before #34 execution,
bind the formal Store ID/code, review metadata warnings, freeze the source and
authorize import plus post-import reconciliation. Do not substitute the
parser's assumed 924 inventory total for the source count 982.

## 6. Future Store conclusion

**No code change or Mini Program re-release is required for an ordinary future
Store.** Public Store/region discovery, map markers, Store detail, exact local
price and inventory are API-driven. Once a Store and its parent data are valid,
ACTIVE, correctly scoped and populated, the already released Mini Program reads
it dynamically.

Operational prerequisites still apply: legal Store data and coordinates,
role/scope provisioning, shared SKU association, local price, opening inventory,
image/domain compliance and activation approval. A genuinely new business rule,
service workflow, domain or privacy type would be new scope and could require a
code/review/release cycle; ordinary Store growth does not.

## 7. Consolidated external help / authorization needed

1. **Fred + Owner:** authorize an actual-code commit/PR with the exact R2 tree,
   then independently review it and require formal green candidate CI.
2. **Owner/production operator:** resolve and independently verify
   `api.pamboo.asia` TLS plus production isolation, capacity, backup/restore,
   secrets, monitoring and immutable artifact promotion. No production action
   is authorized by this document.
3. **WeChat administrator:** verify subject/category/filing, legal AppID,
   request/download/media domains, privacy guide, reviewer account, upload,
   review and final publication choice.
4. **#208 Fred + Owner:** review exact one-shot initializer SHA
   `6022019067d685f8715b4668a3a1ed39cc8062db5a1727f46b8c15b8aff1ed8d`,
   then authorize exact actor/store/account inputs, bounded two-store UAT and the
   same tool's RETIRE cleanup. Its isolated PostgreSQL checks are 3/3 PASS; no
   Staging write has occurred.
5. **Migration owner/store operator:** provide the protected East candidate
   location and exact checksum/report totals, then separately authorize the #34
   freeze/import/reconciliation window.
6. **Business/BOS owner:** either supply approved, zero-incremental-cost actual
   catalog imagery and domain evidence or explicitly accept placeholder/no-image
   launch behavior. Do not infer this from curated static demo assets.

Until these human/owner gates are satisfied: production and WeChat release are
NO-GO; `STAGING_READY=false` remains unchanged.
