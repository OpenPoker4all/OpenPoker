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
  "compose exec -T game cat /data/backup-"*) cat "$DATA/$(basename "$6")" ;;
  "compose exec -T game rm -f /data/backup-"*) rm -f "$DATA/$(basename "$7")" ;;
  "compose exec -T game find /data "*) find "$DATA" "${@:7}" ;;
  *) echo "unexpected docker call: $*" >&2; exit 1 ;;
esac
D
chmod +x "$work/bin/docker"
export PATH="$work/bin:$PATH"

cd "$work/deploy"
touch "$DATA/backup-of-another-run.db"
./backup.sh > /dev/null
[[ -e "$DATA/backup-of-another-run.db" ]] || fail "it removed the file of a backup that is still running"
rm "$DATA/backup-of-another-run.db"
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

# The Mac-side check reads the newest backup and reports to the host, also when the backup is damaged.
mkdir -p "$work/host/deploy/backups"
cp "$root/deploy/host_helper.py" "$work/host/deploy/"
cp "${made[0]}" "$work/host/deploy/backups/"
printf '#!/usr/bin/env bash\nexec bash -c "$2"\n' > "$work/bin/ssh"
printf '#!/usr/bin/env bash\ncp "${2#*:}" "$3"\n' > "$work/bin/rsync"
chmod +x "$work/bin/ssh" "$work/bin/rsync"
export DANGG_DEPLOY_HOST=stand-in DANGG_REMOTE_ROOT="$work/host"
"$root/tools/backup-restore-test.sh" > /dev/null
echo damaged > "$work/host/deploy/backups/backup-29990101-000000.db.cms"
if "$root/tools/backup-restore-test.sh" > /dev/null 2>&1; then fail "a damaged backup passed the check"; fi
python3 - "$work/host/deploy/.host-helper.json" <<'P' || fail "the check was not reported"
import json, sys
bad, good = json.load(open(sys.argv[1]))['restoreTests']
assert good['ok'] and '20000 accounts' in good['message'] and not bad['ok'] and bad['kind'] == 'copy', (bad, good)
P

# A damaged backup must leave no database behind.
head -c $((backup_size / 2)) "${made[0]}" > "$work/cut.db.cms"
if "$root/tools/backup-decrypt.sh" "$work/cut.db.cms" "$work/cut.db" > /dev/null 2>&1; then fail "a damaged backup was accepted"; fi
[[ ! -e "$work/cut.db" ]] || fail "a damaged backup left a database"
leftover=("$work"/.backup-decrypt.*)
[[ ${#leftover[@]} == 0 ]] || fail "decryption left temporary files"

# Two runs that start in the same second must not touch each other's files.
cat > "$work/bin/date" <<'D'
#!/usr/bin/env bash
# The first two calls say the same second.
if mkdir "$DATA/../tick1" 2>/dev/null || mkdir "$DATA/../tick2" 2>/dev/null; then echo 20300101-000000; else exec /bin/date "$@"; fi
D
chmod +x "$work/bin/date"
./backup.sh --hourly > /dev/null & one=$!
./backup.sh --hourly > /dev/null & two=$!
wait "$one" || fail "the first of two backups in one second failed"
wait "$two" || fail "the second of two backups in one second failed"
rm "$work/bin/date"
pair=(backups/hourly/*)
[[ ${#pair[@]} == 2 ]] || fail "two backups in one second left ${#pair[@]} files: ${pair[*]}"
for copy in "${pair[@]}"; do
  "$root/tools/backup-decrypt.sh" "$copy" "$work/pair.db" > /dev/null || fail "$copy cannot be read"
  [[ "$(sqlite3 "$work/pair.db" 'SELECT count(*) FROM users')" == 20000 ]] || fail "$copy lost rows"
  rm "$work/pair.db" "$copy"
done

# A run that fails before it has a copy leaves no empty file.
mv "$DATA/ggpoker.db" "$work/away.db"; mkdir "$DATA/ggpoker.db"
if ./backup.sh --hourly > /dev/null 2>&1; then fail "a failed snapshot was reported as success"; fi
rmdir "$DATA/ggpoker.db"; mv "$work/away.db" "$DATA/ggpoker.db"
empty=(backups/hourly/*)
[[ ${#empty[@]} == 0 ]] || fail "a failed snapshot left ${empty[*]}"

# If compression fails, the run fails and nothing that looks like a finished backup appears.
mv "${made[0]}" "$work/first.cms"
printf '#!/bin/sh\necho partial\nexit 1\n' > "$work/bin/gzip"; chmod +x "$work/bin/gzip"
if ./backup.sh --hourly > /dev/null 2>&1; then fail "a failed compression was reported as success"; fi
bad=(backups/hourly/*.cms)
[[ ${#bad[@]} == 0 ]] || fail "a failed compression left ${bad[*]}"

echo "backup.test: ok"
