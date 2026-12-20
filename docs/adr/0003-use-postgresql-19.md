# Use PostgreSQL 19 for development and CI

## Why

PostgreSQL 19.0 was released on 2026-11-19 and is supported until 2031-11-19. PostgreSQL 16 ends support on 2028-11-09. No SafeOps database exists yet, so development (`docker-compose.yml`) and CI move to 19 now. Any production move needs the owner's written approval and follows `docs/POSTGRES-UPGRADE.md`.

- `docker-compose.yml` runs `postgres:19.0-alpine`. Images from 18 on keep data in a per-version folder under `/var/lib/postgresql`, so the volume is mounted there and renamed `postgres19-data`. A PostgreSQL 16 volume is never opened by 19; the old volume is left alone.
- CI pins `mirror.gcr.io/library/postgres:19.0-alpine@sha256:6b82e2d3…` (the index digest was checked with `docker buildx imagetools inspect`).
- `packages/db/src/pg-error.ts`: PostgreSQL 18 and later report a blocked delete of a referenced row (`ON DELETE RESTRICT`) as SQLSTATE `23001`. `isForeignKeyViolation` accepts `23503` and `23001`. A database test creates two tables in a rolled-back transaction and asserts the code on a real server.

## Rehearsal (macOS arm64, Kiri, PostgreSQL 16.16 to 19.0, 2026-12-20)

Source: the development database after migrate + seed (206 tables, 107 migrations, 202 policies).

| Step                                                                       | Observed                                                                                                                                                           |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pre-flight                                                                 | md5 password hashes: 0 rows. Extensions: `pg_trgm, pgcrypto, plpgsql`. `password_encryption = scram-sha-256`.                                                      |
| `scripts/cluster/backup.sh` with PostgreSQL 19 tools against the 16 server | Backup verified: 1.3 MB custom archive, manifest and checksum written.                                                                                             |
| `scripts/cluster/restore-verify.sh` on 19                                  | Failed before this change with `schema "public" does not exist`: see "Script fix" below. After the fix: `Restore verified`.                                        |
| Restore into the provisioned 19 database                                   | Needs the two extension entries left out and the empty `etl` schema dropped (both created by `provision.sql`); exit 0 with `--exit-on-error --single-transaction`. |
| Row counts per table                                                       | 206 tables, identical to the 16 source (`diff` empty). Policy count 202 on both.                                                                                   |
| `bun src/migrate.ts` on the restored 19 database                           | `107 applied, 0 pending, 0 historical`; RLS, grants, views re-applied.                                                                                             |
| RLS probe as `beaconhs_app`                                                | `form_responses`: 0 rows without `app.tenant_id`, 4 rows with the tenant set.                                                                                      |
| App smoke on 19                                                            | Production build started against 19: `/api/health/ready` 200, signed-in `/dashboard` and `/incidents` 200, tenant "Acme Industrial" shown.                         |
| Fresh 19 dev database                                                      | migrate twice: second run `0 pending`; `pg-error.test.ts` 11 of 11 pass including the real-server `23001` test.                                                    |

## Script fix

`restore-verify.sh` dropped the new database's `public` schema whenever the archive's table of contents listed a `public` schema. `pg_restore` prints `-- *not* creating schema, since initdb creates it` for that entry (PostgreSQL 16.16 and 19.0 tools both do), so the restore then failed on `CREATE EXTENSION … WITH SCHEMA public`. The script now asks `pg_restore --schema-only --file=-` whether it will really run `CREATE SCHEMA public` and drops only then. This also failed with PostgreSQL 16 tools before the change.

## Consequences

- Developers need a fresh database after pulling this change (new volume name); `bun run db:migrate` and `bun run db:seed` rebuild it.
- A SafeOps migration that relies on behaviour changed in 17-19 is tested in CI against 19 only.
