# Staging-only Store Web review candidate — NOT DEPLOYABLE

This is a **source review proposal**, not an approved release, published GitHub
artifact, or instruction to change a server. No new branch, PR, merge, SSH write,
GitHub Variable change, or Staging deployment was performed to prepare it.

## Exact source and scope

- Deployed Web baseline, also current `main`: `748f8c4a7c84844bfa1edda2d8843d8c9daae98b`.
- Two existing Store-only fixes applied without committing to a detached baseline
  worktree: `c719611a2117b98dc9f5bfefa5186acf63524920` and
  `31233fd9d5e5ac7d4ae9d32030fac974ede3a0b8`.
- `store-web-only.patch` contains exactly **7 files under `apps/store-web/src/`**:
  dashboard links/permission feedback, known denied deep links, and regression
  tests. It changes no Admin UI source, API, Worker, database schema, migrations,
  Caddy, Compose, payments, stock, permissions, or deployment switches.
- The current integration branch contains many additional changes and is **not**
  the source of this narrow proposal. Do not deploy the integration branch as a
  substitute for reviewing this patch.

## Reproduction and current evidence

1. In an isolated detached worktree at the exact baseline, apply
   `store-web-only.patch` with `git apply --check` then `git apply`.
2. Install from the existing lockfile with `pnpm install --frozen-lockfile`.
3. Run Store tests, lint, typecheck, and the standard dependency-aware
   Turborepo Store/HQ build with `VITE_API_BASE_URL=''`.
4. Check that only the 7 listed Store source files differ from the baseline,
   and that both built sites use same-origin API URLs. Review bundle hashes
   and reproducibility before any one-time release is authorized.

Local synthetic verification on 2026-11-29:

- Store Web Vitest: **16 files, 51 tests PASS** against the deployed baseline.
- Store Web lint and typecheck: **PASS**.
- Store/HQ dependency-aware build: **PASS**, with a Vite chunk-size warning in
  unchanged Admin UI. Build bytes are not a deployment approval.
- Full monorepo `pnpm check`: **exit 0** in the detached candidate worktree.
  Turborepo uses a shared worktree cache, so independent Store tests and the
  explicit scoped build above are the primary candidate-specific evidence.
- Exact patch SHA-256, the build files referenced by each `index.html`, and
  their SHA-256 digests are recorded in `manifest.json`. These are
  **reproducibility checks**, not uploaded or authorized release artifacts.

## Existing live Staging STOP conditions

The Mac SSH operator's read-only 2026-11-29 handoff reported:

- Web Store/HQ `current` and release markers = baseline `748f8c4...`, while
  host `staging-web.active` and GitHub `STAGING_WEB_RELEASE_SHA` = `ad58d035...`.
- `STAGING_READY=false`, `STAGING_WEB_ENABLED=true`; these remain unchanged.
- The live API/Worker revision `e4c1117...` is healthy now but its last deployment
  run ended in a capacity-gate failure; it is not an approved successful backend
  deployment baseline.
- The current protected Web release workflow accepts artifacts from successful
  **main CI only**. This patch is deliberately **not** marked as a merged-main
  artifact and contains no fake `.xiaohai-release-revision` marker.

Before ANY Staging write, the real owner/operator must obtain (a) independent
non-author human review of the **exact** source/patch and an approved reviewed
Staging-only artifact path, and (b) a **separate exact one-time operation
authorization** for the Web-state reconciliation and eventual release. Under
the existing shared deployment lock, recheck host fingerprint, disk/inodes,
live Caddy/Compose mounts, both current/rollback symlinks, release markers,
backups and usable restore, API/DB/Redis health, script hashes and live state.
Keep the verified current Web and rollback assets protected. On any mismatch,
stop without changing state; do not silently turn on deployment flags.

## Never do as a shortcut

- Do not merge `main`, replace live Web assets/symlinks, change the guard or
  GitHub Variables, create an unreviewed custom release, or deploy API/Worker.
- Do not run database migrations, inventory/order/payment writes, cleanup,
  retention execution, production operations, or paid AI.
- A test PASS in this detached review candidate is **not** a Staging runtime
  PASS. Issue #116 remains open until an approved rollout and browser evidence.
