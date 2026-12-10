# CMS HOME one-shot permission privileged runbook

This runbook is the independently controlled boundary for
`apps/api/provision-cms-home-permission.mjs`. The program validates the live
database and RBAC state; it does not authenticate a GitHub approval comment by
itself. A production GRANT may only be invoked from the protected production
operations channel after this runbook is completed by an operator other than
the target account.

## Required approval binding

Before creating any runtime environment, the privileged operator must retrieve
the Owner approval from GitHub with an authenticated read-only API call and
save the unmodified response in a root-owned evidence directory. Verify all of
the following, and stop on any missing or ambiguous field:

- author is the expected Owner and the approval is still within its stated
  expiry;
- all later issue comments have been reviewed and do not revoke or supersede
  the approval;
- the approval binds the exact operator name and account UUID, target login and
  account UUID, production database name and PostgreSQL system identifier;
- the approval binds the exact script SHA-256 and permits only the one-shot
  `cms.home.manage` role;
- the target is distinct from the operator, is enabled, and has exactly one
  GLOBAL scope; the operator is enabled and has exact GLOBAL + `staff.manage`;
- the approval states the GRANT deadline and permits the corresponding RETIRE.

Record those exact values in a root-owned, mode `0400` environment file under
the protected evidence directory. The unprivileged target must not be able to
create, replace or edit that directory or file. Values typed ad hoc into a
shell, supplied by the target account, or copied from an unverified message are
not an approval record and must be rejected operationally.

## GRANT

1. Acquire the production RBAC administration lock and retain it for the whole
   invocation. Confirm the production hostname, database name, system
   identifier and script SHA-256 against the protected approval record.
2. Load only the protected environment file and execute the reviewed program
   from the approved immutable API image. Do not use a mutable checkout or a
   different image tag.
3. Require `CMS_HOME_GRANT_OK`, preserve its redacted output and confirm the
   `cms.home.authority.grant` audit row contains the same approval, operator,
   target, database, system identifier and script hash.
4. Do not repeat GRANT. The program checks the retained grant audit under the
   RBAC transaction lock, so RETIRE cannot make the approval reusable.

## Publish and RETIRE

Use only the normal authenticated CMS API for the separately approved HOME
content. Whether publish succeeds or fails, invoke RETIRE with the same
protected approval binding. RETIRE may run after the GRANT deadline so an
expired window cannot strand authority. Require `CMS_HOME_RETIRE_OK`, confirm
the one-shot role is absent, the target session version increased exactly once,
and unrelated roles/scopes remain unchanged.

If RETIRE fails, stop publishing, disable the target through the normal staff
administration path when authorized, preserve the approval record and evidence,
and escalate. Never delete audit rows, alter scopes with SQL, create another
role, or reuse the approval ID.
