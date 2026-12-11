# Meiping import one-time permission runbook

This runbook covers only the temporary RBAC roles needed for the reviewed
Meiping preview/approval/execution workflow. It does not authorize an import,
enable an execution flag, create accounts or stores, or change data scopes.

## Fixed permission matrix

Both target accounts must already be enabled, independently named staff
accounts with exactly one `STORE` scope equal to the approved store. They must
already hold `stores.read` through the normal staff-management path.

| Identity | Temporary role permissions |
| --- | --- |
| Import operator | `meiping.import.preview`, `meiping.import.execute` |
| Independent approver | `meiping.import.approve` |

The accounts and UUIDs must be distinct. Neither role contains `staff.manage`,
`GLOBAL`, wildcard permissions, another store scope, or an import permission
belonging to the other identity.

The temporary import identities must **not** receive the general inventory
write permissions `inventory.receive` or `inventory.stocktake`. Ordinary store
staff keep those permissions for their normal work; the Meiping routes accept
the dedicated import permissions for import identities, so there is no reason
to grant general stock-write authority to an importer. `stores.read` is the only
base permission the import accounts need.

## Owner approval evidence

Before `GRANT`, independently obtain an Owner approval that names and binds:

- the privileged GLOBAL + `staff.manage` operator account UUID;
- both target account UUID/login pairs and their duties;
- the exact store UUID;
- production database name and PostgreSQL system identifier;
- exact provisioner SHA-256;
- approval ID and expiry epoch;
- permission matrix above; and
- both `GRANT` and the corresponding `RETIRE`.

Save the unmodified approval response and the exact environment binding in a
root-owned `0700` evidence directory. The environment file must be a regular,
non-symlink, root-owned `0400` file. Never place passwords, tokens or database
URLs in the approval record, command history, Git or review comments.

The execution operator must verify the approval has not been revoked and that
the current time is within the approval window before `GRANT`. `RETIRE` uses
the same binding and may run after expiry so temporary authority cannot be
stranded.

## GRANT

Run `apps/api/provision-meiping-import-authority.mjs` only from the exact
reviewed immutable API image as root, on the approved production database
network, with the protected environment binding. Require
`MEIPING_GRANT_OK` exactly once.

The program validates the script hash and database identity before opening its
transaction. Under the shared staff-RBAC advisory transaction lock it rechecks
the privileged operator, exact target UUID/login pairs, enabled state, exact
STORE scopes, pre-existing `stores.read`, absence of managed temporary
permissions, approval replay and permission catalog. It then creates only the
two fixed roles, writes durable audit records and increments each target's
`sessionVersion`.

After GRANT, the two users must reauthenticate. Do not enable any Meiping write
gate until the separately approved preview/batch/source/window checks pass.

## RETIRE and failure handling

Whether the business operation succeeds or fails, run `RETIRE` with the same
operator, approval ID/expiry, script hash, target UUID/login pairs, store and
database binding. The program verifies the original grant audit and exact role
contents, removes only those two role assignments/roles, preserves unrelated
roles and audit records, writes retirement audits and increments both session
versions again.

If RETIRE fails, stop the import workflow, keep all execution gates closed
(`MEIPING_IMPORT_EXECUTION_ENABLED=false` and restart the API if necessary),
preserve the protected evidence and retry RETIRE from the same immutable image.
Do **not** assume the GLOBAL owner can disable the target through the normal
staff-administration path: the delegation ceiling blocks managing an account
that holds permissions the owner does not hold. Escalate to Fred if RETIRE
cannot complete; never delete audit rows, edit roles with SQL, expand scopes,
reuse the approval, or create a replacement privileged account.

## Temporary privilege window

The authority exists from a successful `GRANT` until `RETIRE` completes. The
approval expiry is **not** an automatic role revocation: nothing removes the
roles at expiry. The operator must run RETIRE after the business operation (or
after any failure), and the execution switch stays off by default. Do not
report automatic revocation.

`GRANT` rechecks the Owner deadline after acquiring the RBAC lock, so a lock
wait cannot consume an expired approval.
