#!/usr/bin/env bash
# Prove that the newest encrypted backup can be read. Runs on the operator's Mac, the only place with the key.
#
#   tools/backup-restore-test.sh
#
# Fetches the newest daily backup, decrypts and checks it, removes the readable copy, and reports the result to
# the host, where the admin's Backups page shows it.
set -euo pipefail
umask 077
HOST="${DANGG_DEPLOY_HOST:-dexter}"
ROOT="${DANGG_REMOTE_ROOT:-dangro}"
ROOT="${ROOT#\~/}"
here="$(cd "$(dirname "$0")" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
deploy="$(printf '%q' "$ROOT")/deploy"

report() { # report true|false <message>
  python3 -c 'import json,sys; print(json.dumps({"ok": sys.argv[1] == "true", "message": sys.argv[2]}))' "$1" "$2" > "$work/result"
  ssh "$HOST" "cd $deploy && python3 host_helper.py production copy-tested $(printf '%q' "$(cat "$work/result")")" </dev/null
  echo "backup-restore-test: $2"
}

newest="$(ssh "$HOST" "cd $deploy/backups && ls -1 backup-*.db.cms | sort | tail -1" </dev/null)"
[[ "$newest" =~ ^backup-[0-9]{8}-[0-9]{6}\.db\.cms$ ]] || { echo 'backup-restore-test: no backup found' >&2; exit 1; }
rsync -az "$HOST:$ROOT/deploy/backups/$newest" "$work/"
if result="$("$here/backup-decrypt.sh" "$work/$newest" "$work/restored.db" 2>&1)"; then
  users="$(sed -nE 's/.*ok \(([0-9]+) users\).*/\1/p' <<< "$result")"
  report true "$newest was decrypted and is intact, with ${users:-0} accounts."
else
  report false "$newest could not be read: $(tail -1 <<< "$result" | sed "s|$work/||g")"
  exit 1
fi
