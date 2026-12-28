#!/bin/sh
set -eu

umask 077

archive_input=${1:-}
if [ -z "$archive_input" ] || [ ! -f "$archive_input" ]; then
  echo 'Usage: scripts/cluster/restore-verify.sh /path/to/beaconhs-*.dump[.age]' >&2
  exit 1
fi
: "${PGHOST:?Set PGHOST for the disposable restore cluster}"
: "${PGUSER:?Set PGUSER to a PostgreSQL administrator on the disposable restore cluster}"

for command_name in createdb dropdb pg_restore psql; do
  if ! command -v "$command_name" >/dev/null 2>&1; then
    echo "Required command not found: $command_name" >&2
    exit 1
  fi
done

owner_role=${DATABASE_OWNER_ROLE:-beaconhs_owner}
case "$owner_role" in
  *[!a-z0-9_]* | '')
    echo 'DATABASE_OWNER_ROLE contains invalid characters.' >&2
    exit 1
    ;;
esac

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | awk '{print $1}'
}

# The checksum file names each file it covers. Reading the name matters: a genuine
# checksum of another backup must not vouch for this one.
verify_checksum() {
  expected=$(awk -v name="$(basename "$1")" '$2 == name || $2 == "*" name { print $1 }' "$checksum_file")
  if [ -z "$expected" ] || [ "$expected" != "$(sha256_of "$1")" ]; then
    echo "Backup checksum verification failed: $1" >&2
    exit 1
  fi
}

# Check the origin before anything decrypts, parses or loads the archive.
checksum_file="$archive_input.sha256"
manifest="$archive_input.manifest.tsv"
if [ "${RESTORE_ALLOW_UNSIGNED:-false}" = 'true' ]; then
  echo 'WARNING: the origin of this backup is not verified (RESTORE_ALLOW_UNSIGNED=true).' >&2
  if [ -f "$checksum_file" ]; then verify_checksum "$archive_input"; fi
else
  : "${BACKUP_SIGNER_PUBLIC_KEY:?Set BACKUP_SIGNER_PUBLIC_KEY to the public key of the backup signer}"
  signers=$(mktemp "${TMPDIR:-/tmp}/beaconhs-signers.XXXXXX")
  printf 'beaconhs-backup %s\n' "$(cat "$BACKUP_SIGNER_PUBLIC_KEY")" >"$signers"
  signature_valid=false
  if [ -f "$checksum_file.sig" ] && ssh-keygen -q -Y verify -f "$signers" -I beaconhs-backup \
    -n beaconhs-backup -s "$checksum_file.sig" <"$checksum_file" >/dev/null; then
    signature_valid=true
  fi
  rm -f "$signers"
  if [ "$signature_valid" != 'true' ]; then
    echo 'Backup signature verification failed. Set RESTORE_ALLOW_UNSIGNED=true only for a backup whose origin you know.' >&2
    exit 1
  fi
  verify_checksum "$archive_input"
  verify_checksum "$manifest"
fi

archive="$archive_input"
decrypted_tmp=''
actual_manifest=''
if [ "${archive_input##*.}" = 'age' ]; then
  : "${BACKUP_AGE_IDENTITY:?Set BACKUP_AGE_IDENTITY to decrypt this backup}"
  if ! command -v age >/dev/null 2>&1; then
    echo 'The age command is required to decrypt this backup.' >&2
    exit 1
  fi
  decrypted_tmp=$(mktemp "${TMPDIR:-/tmp}/beaconhs-restore.XXXXXX")
  age --decrypt --identity "$BACKUP_AGE_IDENTITY" --output "$decrypted_tmp" "$archive_input"
  archive="$decrypted_tmp"
fi

database="beaconhs_restore_$(date -u '+%Y%m%d%H%M%S')_$$"
admin_database=${PGDATABASE:-postgres}
keep_database=${KEEP_RESTORE_DB:-false}

# SQL in an archive runs while it is loaded and checked, and SET ROLE does not hold it:
# it can RESET ROLE back to the login. So those steps use a temporary login that is not a
# superuser. It bypasses row-level security only to count the rows of every tenant.
restore_login="beaconhs_restore_$$_$(od -An -N4 -tx1 /dev/urandom | tr -d ' \n')"
RESTORE_LOGIN_PASSWORD=$(od -An -N24 -tx1 /dev/urandom | tr -d ' \n')
export RESTORE_LOGIN_PASSWORD

as_admin() {
  PGDATABASE="$admin_database" psql -X -q -v ON_ERROR_STOP=1 \
    -v login="$restore_login" -v owner_role="$owner_role"
}

as_restore_login() {
  PGUSER="$restore_login" PGPASSWORD="$RESTORE_LOGIN_PASSWORD" PGDATABASE="$database" "$@"
}

cleanup() {
  if [ "$keep_database" != 'true' ]; then
    dropdb --if-exists --maintenance-db="$admin_database" "$database" >/dev/null 2>&1 || true
  fi
  # A retained database may still hold objects of the login, so it is at least disabled.
  if ! as_admin >/dev/null 2>&1 <<'SQL'
DROP ROLE IF EXISTS :"login";
SQL
  then
    as_admin >/dev/null 2>&1 <<'SQL' || echo "Could not remove the login $restore_login. Drop it manually." >&2
ALTER ROLE :"login" NOLOGIN NOBYPASSRLS PASSWORD NULL;
SQL
  fi
  if [ -n "$decrypted_tmp" ]; then rm -f "$decrypted_tmp"; fi
  if [ -n "$actual_manifest" ]; then rm -f "$actual_manifest"; fi
}
trap cleanup EXIT HUP INT TERM

pg_restore --list "$archive" >/dev/null
# pg_restore only emits CREATE SCHEMA public for some archives; for others it
# prints "-- *not* creating schema, since initdb creates it" (PostgreSQL 16 and
# 19 both do this for a BeaconHS dump). Ask pg_restore what it will really run.
archive_creates_public_schema=false
if pg_restore --schema-only --no-owner --no-privileges --file=- "$archive" |
  grep -q '^CREATE SCHEMA public;'; then
  archive_creates_public_schema=true
fi

as_admin <<'SQL'
\getenv password RESTORE_LOGIN_PASSWORD
CREATE ROLE :"login" LOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION BYPASSRLS PASSWORD :'password';
GRANT :"owner_role" TO :"login" WITH INHERIT TRUE, SET TRUE;
SQL

createdb --maintenance-db="$admin_database" --template=template0 --owner="$owner_role" "$database"
# PostgreSQL creates public in every new database. A pg_dump archive also owns
# that schema when BeaconHS has transferred it to the dedicated owner, so the
# restore would otherwise fail with "schema public already exists". Drop only
# the empty schema in this brand-new disposable database, and only when the
# validated archive declares that it will recreate it.
if [ "$archive_creates_public_schema" = 'true' ]; then
  PGDATABASE="$database" psql -X -v ON_ERROR_STOP=1 <<'SQL'
DROP SCHEMA public;
SQL
fi
as_restore_login pg_restore \
  --exit-on-error \
  --single-transaction \
  --no-owner \
  --no-privileges \
  --role="$owner_role" \
  --dbname="$database" \
  "$archive"

actual_manifest=$(mktemp "${TMPDIR:-/tmp}/beaconhs-manifest.XXXXXX")
as_restore_login psql -X -v ON_ERROR_STOP=1 -At -F '	' >"$actual_manifest" <<'SQL'
select 'public_tables', count(*)::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','p');
select 'public_views', count(*)::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('v','m');
select 'forced_rls_tables', count(*)::text from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relforcerowsecurity;
select 'tenant_policies', count(*)::text from pg_policies where schemaname='public' and policyname='tenant_isolation';
select 'migration_rows', count(*)::text from drizzle.__drizzle_migrations;
select 'tenants', count(*)::text from public.tenants;
select 'attachments', count(*)::text from public.attachments;
select 'form_responses', count(*)::text from public.form_responses;
select 'invalid_foreign_keys', count(*)::text from pg_constraint where contype='f' and not convalidated;
SQL

# The final owner query uses a transaction-local setting so the role name is a
# bound value rather than interpolated SQL.
wrong_owner=$(as_restore_login psql -X -v ON_ERROR_STOP=1 -At \
  -v owner_role="$owner_role" <<'SQL'
select count(*)
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public'
  and c.relkind in ('r', 'p', 'v', 'm', 'S')
  and pg_get_userbyid(c.relowner) <> :'owner_role';
SQL
)
if [ "$wrong_owner" != '0' ]; then
  echo "Restore verification found $wrong_owner public objects with the wrong owner." >&2
  exit 1
fi

if [ -f "$manifest" ]; then
  while IFS="$(printf '\t')" read -r key expected; do
    case "$key" in
      public_tables | public_views | forced_rls_tables | tenant_policies | migration_rows | tenants | attachments | form_responses)
        actual=$(awk -F '\t' -v wanted="$key" '$1 == wanted { print $2 }' "$actual_manifest")
        if [ "$actual" != "$expected" ]; then
          echo "Restore verification mismatch for $key: expected $expected, got $actual" >&2
          exit 1
        fi
        ;;
    esac
  done <"$manifest"
fi

invalid_foreign_keys=$(awk -F '\t' '$1 == "invalid_foreign_keys" { print $2 }' "$actual_manifest")
rm -f "$actual_manifest"
actual_manifest=''
if [ "$invalid_foreign_keys" != '0' ]; then
  echo "Restore contains $invalid_foreign_keys unvalidated foreign keys." >&2
  exit 1
fi

if [ "$keep_database" = 'true' ]; then
  echo "Restore verified and retained: $database"
else
  echo "Restore verified; disposable database will be removed: $database"
fi
