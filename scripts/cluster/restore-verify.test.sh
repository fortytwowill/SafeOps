#!/usr/bin/env bash
# Runs the restore drill against stand-in PostgreSQL tools that record each login.

set -euo pipefail

script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
subject="${script_dir}/restore-verify.sh"
test_root="$(mktemp -d)"
trap 'rm -rf "$test_root"' EXIT
mkdir "$test_root/bin"
export CALLS="$test_root/calls"
: > "$CALLS"

for tool in createdb dropdb pg_restore psql; do
  cat > "$test_root/bin/$tool" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
tool="$(basename "$0")"
sql=''
if [ "$tool" = psql ]; then sql="$(tr '\n' ' ')"; fi
printf '%s|%s|%s|%s\n' "$tool" "$PGUSER" "$*" "$sql" >> "$CALLS"
case "$sql" in
  *invalid_foreign_keys*) printf 'invalid_foreign_keys\t0\n' ;;
  *'relowner'*) echo 0 ;;
esac
MOCK
  chmod +x "$test_root/bin/$tool"
done

archive="$test_root/beaconhs-test.dump"
echo archive > "$archive"
PATH="$test_root/bin:$PATH" PGHOST=localhost PGUSER=postgres PGPASSWORD=admin-secret \
  sh "$subject" "$archive" > /dev/null

fail() {
  echo "$1" >&2
  cat "$CALLS" >&2
  exit 1
}

grep -q '^psql|postgres|.*CREATE ROLE .* NOSUPERUSER ' "$CALLS" ||
  fail 'The drill did not create a login without superuser rights.'
grep -q '^pg_restore|beaconhs_restore_[^|]*|.*--dbname=' "$CALLS" ||
  fail 'The archive was not loaded by the temporary login.'
# Reading a restored view or table can run SQL from the archive as well.
if grep '|postgres|' "$CALLS" | grep -q -e '--dbname=' -e 'public\.tenants' -e 'relowner'; then
  fail 'The administrator touched the restored contents.'
fi
grep -q '^psql|postgres|.*DROP ROLE IF EXISTS' "$CALLS" || fail 'The temporary login was not removed.'

echo 'restore-verify tests passed'
