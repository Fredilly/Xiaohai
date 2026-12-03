# V1 f52 business candidate R2 validation

- Completed UTC: `2026-12-03T02:17:16Z`
- Base: `f52b306bb74bd7b91f38eb08b6cdc613bb2d518b`
- Candidate patch SHA-256: `b68f9648394d2a9d7befd05077fb05ff7e9770de72eab3dfde07e9542d9aa459`
- Candidate size: 62 files, 5726 insertions, 270 deletions

## Exact-candidate checks

| Check | Result |
| --- | --- |
| Clean f52 `git apply --check` | PASS |
| Clean f52 actual apply and 62-file/stat comparison | PASS |
| Candidate `git diff --check` | PASS |
| Forbidden migration/deferred path scan | PASS |
| Sensitive-material pattern scan | PASS |
| API/HQ typecheck, lint and production build | PASS |
| Contracts tests | 75/75 PASS |
| API non-integration tests | 281/281 PASS |
| Admin Web tests | 106/106 PASS |
| Store Web tests | 93/93 PASS |
| Mini Program tests | 238/238 PASS |
| PostgreSQL candidate integration | 24/24 PASS |
| Playwright browser interaction | 2/2 PASS |

## PostgreSQL isolation

- Used disposable local `postgres:16-alpine` containers only.
- Docker published each random PostgreSQL port as `127.0.0.1:<random-port>`; non-loopback binding was a fail-closed condition.
- `DATABASE_URL` and `TEST_DATABASE_URL` were identical for every test process.
- The final allowlisted suites used the dedicated database name `xiaohai_test` required by their own guard.
- Every container had an `EXIT/INT/TERM` cleanup trap and no candidate test container remained afterward.
- No shared, Staging or production database endpoint was contacted.

## Required regressions

- Opening stock: zero/positive durable replay, simultaneous same-key calls, actor mismatch, payload mismatch, single inventory ledger and single audit effect.
- Food boundary: both zero and positive generic opening counts rejected for a food-controlled SKU; ordinary merchandise remains supported.
- RBAC: mutation waits behind the shared advisory lock, then rejects after concurrent actor disable, GLOBAL removal or `staff.manage` removal; target data, role and audit effects remain unchanged.
- HQ editor: real Chromium interaction proves that save-in-flight disables store switching and close, ignores Escape and overlay dismissal, and closes only after the active editor completes.

## Failures resolved during validation

- Workspace production exports were built before database migration tooling was rerun.
- Extended integration tests initially rejected a non-allowlisted disposable database name; they were rerun against a fresh local `xiaohai_test` container and passed 7/7.
- Two Mini Program positive-image fixtures used the reserved `.invalid` domain, conflicting with the intended unsafe-image filter. Only those positive fixtures were changed to `cdn.example.com`; the full Mini Program suite then passed 238/238.

No required test was reported as PASS without execution. No deployment, migration generation, shared database write or UAT repetition occurred.
