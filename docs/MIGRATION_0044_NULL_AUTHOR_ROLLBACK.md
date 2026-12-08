# Migration 0044 — NULL author compatibility and rollback

Status: review candidate. This document does not authorize a production migration,
rollback or data repair. Each action still needs an approved window and backup.

## What 0044 changes

`packages/db/migrations/0044_short_oracle.sql` contains only:

```sql
ALTER TABLE "books" ALTER COLUMN "author" DROP NOT NULL;
```

The candidate code accepts `author = NULL` when reading and editing legacy books,
shows `作者不详` in HQ Admin, Store Web and the Mini Program, and keeps new-book
validation unchanged (`author` is still required when creating a book).

## Rollback matrix

| State | Code rollback to d52 or another author-required build | Restore `author NOT NULL` |
| --- | --- | --- |
| Before 0044 | Allowed (no schema change) | Not applicable |
| After 0044, before any NULL author is stored | Allowed | Allowed |
| After 0044, NULL authors stored | **FORBIDDEN** | **FORBIDDEN until every NULL is resolved** |

Reason: the pre-0044 API rejects NULL authors in book lookup and public inventory,
so old code plus NULL rows is an incompatible combination. `SET NOT NULL` also
fails while NULL rows exist (`column "author" of relation "books" contains null values`).

## Detect the current state

Run read-only, inside the approved database session:

```sql
SELECT count(*) AS null_author_books FROM books WHERE author IS NULL;
SELECT count(*) AS empty_author_books FROM books WHERE author = '';
SELECT version FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 1;
```

- `null_author_books = 0` and `empty_author_books = 0`: code rollback followed by
  `ALTER TABLE books ALTER COLUMN author SET NOT NULL;` is technically possible.
- `null_author_books > 0`: do **not** roll back to d52 or restore NOT NULL.

## Compatible recovery when NULL authors exist

Choose one approved path:

1. **Stay on a NULL-compatible build** (forward fix). This is the default.
2. **Backup restore** to a verified point before the migration/import, with the
   old code version, after confirming the restore is complete and isolated.
3. **Forward data repair** after business approval: supply genuine authors, or
   quarantine/exclude the affected books from the catalog, until
   `SELECT count(*) FROM books WHERE author IS NULL` is zero; then restore the
   constraint and verify the old code against the repaired data.

Never fabricate an author, never write an empty string, and never weaken the
constraint check to force a rollback.

## Required evidence before any rollback decision

- Approved change/rollback record and execution owner.
- Verified backup identity plus a disposable restore test.
- Counts of NULL/empty authors before and after.
- Confirmation that no incompatible image is running against the database.
- Audit receipt for any data repair.

## Compatibility note

The 0759Z production candidate accepts NULL in `publicInventoryItemSchema` and
`bookLookupResponseSchema`; d52 rejects both. Therefore the database schema and
the running code version must be treated as one unit.
