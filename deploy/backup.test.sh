#!/usr/bin/env bash
# Offline test of backup.sh and tools/backup-decrypt.sh with a stand-in for docker and a throwaway key.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail() { echo "backup.test: $1" >&2; exit 1; }

# macOS ships LibreSSL as openssl; the scripts need OpenSSL 3.
[[ -x /opt/homebrew/opt/openssl@3/bin/openssl ]] && export PATH="/opt/homebrew/opt/openssl@3/bin:$PATH"

mkdir -p "$work/deploy" "$work/bin" "$work/data"
cp "$root/deploy/backup.sh" "$work/deploy/"
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=backup-test \
  -keyout "$work/key.pem" -out "$work/deploy/backup-recipient.pem" 2>/dev/null
export DANGG_BACKUP_KEY="$work/key.pem" DATA="$work/data"

sqlite3 "$DATA/ggpoker.db" "CREATE TABLE users(id INTEGER, note TEXT);
  WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<20000)
  INSERT INTO users SELECT i, 'the same words in every row' FROM n;"

# Stands in for the three docker compose calls: snapshot, copy out, clean the data volume.
cat > "$work/bin/docker" <<'D'
#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *"VACUUM INTO"*) name="$(grep -oE 'backup-[0-9-]+\.db' <<<"$*" | head -1)"; sqlite3 "$DATA/ggpoker.db" "VACUUM INTO '$DATA/$name'" ;;
  "compose cp "*) cp "$DATA/$(basename "$3")" "$4" ;;
  *"rm -f /data/backup-"*) rm -f "$DATA"/backup-*.db ;;
  *) echo "unexpected docker call: $*" >&2; exit 1 ;;
esac
D
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH"

cd "$work/deploy"
./backup.sh > /dev/null
shopt -s nullglob
made=(backups/backup-*.db.cms)
[[ ${#made[@]} == 1 ]] || fail "expected one backup-<stamp>.db.cms, found ${#made[@]}"
left=(backups/* "$DATA"/backup-*)
[[ ${#left[@]} == 1 ]] || fail "extra files left behind: ${left[*]}"

plain_size="$(wc -c < "$DATA/ggpoker.db")"
backup_size="$(wc -c < "${made[0]}")"
(( backup_size * 3 < plain_size )) || fail "backup is not compressed ($backup_size of $plain_size bytes)"

"$root/tools/backup-decrypt.sh" "${made[0]}" "$work/restored.db" > /dev/null
[[ "$(sqlite3 "$work/restored.db" 'SELECT count(*) FROM users')" == 20000 ]] || fail "restored backup lost rows"

# Backups made before compression must stay readable.
openssl cms -encrypt -binary -aes-256-gcm -recip backup-recipient.pem -keyopt rsa_padding_mode:oaep \
  -outform DER -in "$DATA/ggpoker.db" -out "$work/old.db.cms"
"$root/tools/backup-decrypt.sh" "$work/old.db.cms" "$work/old.db" > /dev/null
[[ "$(sqlite3 "$work/old.db" 'SELECT count(*) FROM users')" == 20000 ]] || fail "an uncompressed backup is no longer readable"

# A damaged backup must leave no database behind.
head -c $((backup_size / 2)) "${made[0]}" > "$work/cut.db.cms"
if "$root/tools/backup-decrypt.sh" "$work/cut.db.cms" "$work/cut.db" > /dev/null 2>&1; then fail "a damaged backup was accepted"; fi
[[ ! -e "$work/cut.db" ]] || fail "a damaged backup left a database"
leftover=("$work"/.backup-decrypt.*)
[[ ${#leftover[@]} == 0 ]] || fail "decryption left temporary files"

# If compression fails, the run fails and nothing that looks like a finished backup appears.
mv "${made[0]}" "$work/first.cms"
printf '#!/bin/sh\necho partial\nexit 1\n' > "$work/bin/gzip"; chmod +x "$work/bin/gzip"
if ./backup.sh --hourly > /dev/null 2>&1; then fail "a failed compression was reported as success"; fi
bad=(backups/hourly/*.cms)
[[ ${#bad[@]} == 0 ]] || fail "a failed compression left ${bad[*]}"

echo "backup.test: ok"
