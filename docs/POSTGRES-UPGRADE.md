# Upgrading PostgreSQL 16 to 19 (dump and restore)

This moves a SafeOps database from a PostgreSQL 16 cluster to a new PostgreSQL 19 cluster. The old cluster is never modified, so rollback is a connection-string change.

A rehearsal of every step below (PostgreSQL 16.16 to 19.0, 206 tables, 107 migrations) is recorded in [ADR 0003](adr/0003-use-postgresql-19.md).

## Preconditions

- Written owner approval and a maintenance window. SafeOps has no production database yet; this runbook is for a future one.
- PostgreSQL 19 client tools on the machine that runs the commands (`pg_dump`, `pg_restore`, `psql`, `createdb`). A 19 `pg_dump` can read a 16 server.
- A backup of the 16 database that `scripts/cluster/restore-verify.sh` accepts (it restores into a disposable database and compares the manifest). Run it against a 19 server:

  ```sh
  PGHOST=<19 host> PGUSER=postgres PGPASSWORD=… BACKUP_SIGNER_PUBLIC_KEY=<signer .pub> sh scripts/cluster/restore-verify.sh backups/beaconhs-<ts>.dump
  ```

  Expected last line: `Restore verified; disposable database will be removed: …`.

## 1. Pre-flight on the 16 cluster

Run as a superuser. Each check has an expected result.

```sh
# a) no md5 password hashes (md5 password authentication is deprecated since PostgreSQL 18) — expect no rows
psql -h <16 host> -U postgres -d postgres -Atc "SELECT rolname FROM pg_authid WHERE rolpassword LIKE 'md5%'"

# b) extensions are only plpgsql, pgcrypto, pg_trgm — expect exactly those three
psql -h <16 host> -U postgres -d beaconhs -Atc "SELECT extname FROM pg_extension ORDER BY 1"

# c) record row counts per table and the policy count; keep both files
cat > counts.sql <<'SQL'
select table_schema||'.'||table_name, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text
from information_schema.tables where table_schema in ('public','drizzle') and table_type='BASE TABLE' order by 1;
SQL
psql -h <16 host> -U postgres -d beaconhs -At -F "$(printf '\t')" -f counts.sql > counts16.tsv
psql -h <16 host> -U postgres -d beaconhs -Atc "select count(*) from pg_policies" > policies16.txt
```

If (a) returns rows, reset those passwords with `password_encryption = 'scram-sha-256'` on the 16 cluster first.

## 2. Create the 19 cluster

Start PostgreSQL 19 and provision roles, database and grants with the repository script (run as a superuser; four passwords, one per login role):

```sh
psql -h <19 host> -U postgres -d postgres -v ON_ERROR_STOP=1 \
  -v app_password=… -v super_password=… -v auth_password=… -v migrator_password=… -v backup_password=… \
  -f scripts/cluster/provision.sql
```

Check: `psql -h <19 host> -U postgres -Atc 'show server_version'` starts with `19.`.

## 3. Dump from 16, restore into 19

```sh
# The same dump command as scripts/cluster/backup.sh, run with the 19 client.
PGHOST=<16 host> PGDATABASE=beaconhs PGUSER=beaconhs_backup PGPASSWORD=… \
BACKUP_AGE_RECIPIENT=<age recipient> BACKUP_SIGNING_KEY=<signing key> sh scripts/cluster/backup.sh backups

# provision.sql already created the extensions and the empty etl schema in the new database.
# Drop the empty schema and leave the extensions out of the restore: the archive recreates the
# schema (with its contents) and the extensions already exist.
psql -h <19 host> -U postgres -d beaconhs -v ON_ERROR_STOP=1 -c 'DROP SCHEMA IF EXISTS etl'
pg_restore --list backups/beaconhs-<ts>.dump \
  | grep -v -E ' EXTENSION - (pg_trgm|pgcrypto)| COMMENT - EXTENSION (pg_trgm|pgcrypto)' > restore.list
pg_restore --exit-on-error --single-transaction --no-owner --no-privileges \
  --role=beaconhs_owner --use-list=restore.list \
  --dbname=beaconhs -U postgres -h <19 host> backups/beaconhs-<ts>.dump

# Dumps carry no privileges: re-run provision.sql to restore grants and default privileges, then analyze.
psql -h <19 host> -U postgres -d postgres -v ON_ERROR_STOP=1 -q -v app_password=… -v super_password=… -v auth_password=… \
  -v migrator_password=… -v backup_password=… -f scripts/cluster/provision.sql
psql -h <19 host> -U postgres -d beaconhs -c ANALYZE
```

Check: `pg_restore` exits 0 (`--exit-on-error` stops at the first failure).

## 4. Verify against 19

```sh
# rows and policies match the pre-flight records — expect no diff output
psql -h <19 host> -U postgres -d beaconhs -At -F "$(printf '\t')" -f counts.sql | diff counts16.tsv - && echo identical
psql -h <19 host> -U postgres -d beaconhs -Atc "select count(*) from pg_policies" | diff policies16.txt - && echo identical

# migrations apply nothing (set the four database URLs to the 19 cluster first)
cd packages/db && bun src/migrate.ts     # expect: Migration ledger valid: N applied, 0 pending
```

RLS probe: as `beaconhs_app`, `select count(*) from form_responses` returns 0 without `app.tenant_id`; inside a transaction that runs `select set_config('app.tenant_id', '<tenant id>', true)` it returns that tenant's rows.

App smoke: start the web app against 19 and run the checks in `docs/QUICKSTART.md` (health endpoint `/api/health/ready` returns 200, sign in, open the dashboard and one record list).

## 5. Cutover

1. Stop writers: scale web, worker and scheduler to zero.
2. Take a final backup (step 3, first command) and restore it into a freshly provisioned 19 cluster (steps 2-3, then step 4).
3. Point `DATABASE_URL`, `SUPERADMIN_DATABASE_URL` and `MIGRATION_DATABASE_URL` at the 19 cluster.
4. Start web, worker and scheduler. Check `/api/health/ready` and sign in.

## 6. Rollback

Before writers restart, rollback is free: keep the connection strings on the 16 cluster. After writers restart on 19, switching back loses every write made on 19, so decide before step 5.4. Keep the 16 cluster, untouched, for 14 days.

## Behaviour change in PostgreSQL 18 and later

A blocked delete of a row that another row references with `ON DELETE RESTRICT` reports SQLSTATE `23001`, not `23503`. `isForeignKeyViolation` in `packages/db/src/pg-error.ts` accepts both.
