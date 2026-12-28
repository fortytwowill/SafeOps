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

fail() {
  echo "$1" >&2
  cat "$CALLS" >&2
  exit 1
}

sign() {
  (cd "$test_root" && shasum -a 256 "$1" "$1.manifest.tsv" > "$1.sha256")
  rm -f "$test_root/$1.sha256.sig"
  ssh-keygen -q -Y sign -f "$test_root/$2" -n beaconhs-backup "$test_root/$1.sha256" 2> /dev/null
}

restore() {
  PATH="$test_root/bin:$PATH" PGHOST=localhost PGUSER=postgres PGPASSWORD=admin-secret \
    BACKUP_SIGNER_PUBLIC_KEY="$test_root/signer.pub" sh "$subject" "$1" > "$test_root/output" 2>&1
}

for key in signer stranger; do ssh-keygen -q -t ed25519 -N '' -f "$test_root/$key"; done
for name in other.dump beaconhs-test.dump; do
  echo "$name" > "$test_root/$name"
  : > "$test_root/$name.manifest.tsv"
  sign "$name" signer
done
archive="$test_root/beaconhs-test.dump"

refused() {
  if restore "$archive"; then fail "The drill accepted $1."; fi
  if [ -s "$CALLS" ]; then fail "The drill opened $1 before refusing it."; fi
}

cp "$archive" "$test_root/genuine"
echo forged > "$archive"
refused 'a changed archive'
sign beaconhs-test.dump stranger
refused 'an archive that someone else signed'
rm "$archive.sha256.sig"
refused 'an unsigned archive'
cp "$test_root/other.dump.sha256" "$archive.sha256"
cp "$test_root/other.dump.sha256.sig" "$archive.sha256.sig"
refused 'the signed checksum of another backup'
cp "$test_root/genuine" "$archive"
sign beaconhs-test.dump signer
echo 'tenants	0' > "$archive.manifest.tsv"
refused 'a changed manifest'

: > "$archive.manifest.tsv"
restore "$archive" || fail "The drill refused a genuine backup: $(cat "$test_root/output")"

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
