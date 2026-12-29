#!/usr/bin/env bash
# Offline test of nano-backup-pull.sh with stand-ins for ssh, rsync and the disk checks. Needs Linux, as the script does.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
[[ "$(uname)" == Linux ]] || { echo 'nano-backup-pull.test: skipped, needs Linux'; exit 0; }
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
fail() { echo "nano-backup-pull.test: $1" >&2; cat "$work/log" >&2; exit 1; }

export WORK="$work" SRC="$work/host" DEST="$work/off site"
mkdir -p "$work/bin" "$SRC/hourly" "$DEST"
: > "$work/log"
# The backup folders are ordinary folders on their disks, each with its own identifier. Without its disk, a
# folder belongs to the system disk.
printf '#!/bin/sh\nexit 1\n' > "$work/bin/mountpoint"
cat > "$work/bin/findmnt" <<'D'
#!/bin/sh
case "$PWD" in "$SRC") disk=source ;; *) disk=copy ;; esac
if [ -e "$WORK/$disk-unmounted" ]; then echo system-disk; else echo "$disk-disk"; fi
D
cat > "$work/bin/ssh" <<'D'
#!/usr/bin/env bash
command="${!#}"
if [[ -e "$WORK/no-report" && "$command" == *offsite.json* ]]; then exit 255; fi
exec bash -c "$command"
D
cat > "$work/bin/rsync" <<'D'
#!/usr/bin/env bash
for arg in "$@"; do case "$arg" in --files-from=*) list="${arg#*=}" ;; --delete*) exit 9 ;; esac; done
while read -r file; do
  cp -p "$SRC/$file" "./$file"
  if [[ -e "$WORK/damage" ]]; then echo damaged > "./$file"; fi
done < "$list"
D
chmod +x "$work/bin/"*
export PATH="$work/bin:$PATH"
export HOME="$work/home" # Never the real copies, whatever the script does.
export DANGGRO_HOST=stand-in DANGGRO_SRC="$SRC/" DANGGRO_DEST="$DEST" DANGGRO_KEY=/dev/null
export DANGGRO_SRC_UUID=source-disk DANGGRO_DEST_UUID=copy-disk
pull() { bash "$root/deploy/nano-backup-pull.sh" > "$work/log" 2>&1; }
must_fail() { if pull; then fail "$1"; fi; [[ ! -e "$DEST/.last-verified" ]] || fail "$1, and it was marked as verified"; }

today="backup-$(date -u +%Y%m%d)-041501.db.cms"
echo new > "$SRC/$today"
echo key > "$SRC/payment-key.cms"
echo half > "$SRC/$today.partial"
echo hourly > "$SRC/hourly/backup-20260101-000000.db.cms"
old="$DEST/backup-20260101-041501.db.cms"
echo old > "$old"
touch -d '400 days ago' "$old"

for name in DANGGRO_HOST DANGGRO_SRC_UUID DANGGRO_DEST_UUID; do
  if (unset "$name"; pull); then fail "it ran without $name"; fi
done
for disk in copy source; do
  touch "$work/$disk-unmounted"; must_fail "it ran without the $disk disk"; rm "$work/$disk-unmounted"
done
DANGGRO_DEST_UUID=other must_fail 'it wrote to another disk'
DANGGRO_SRC_UUID=other must_fail 'it read from another disk'
[[ ! -e "$DEST/$today" && ! -e "$SRC/.offsite.json" ]] || fail 'a refused run copied or reported something'

pull || fail 'a normal run failed'
[[ "$(cat "$DEST/$today")" == new && "$(cat "$DEST/payment-key.cms")" == key ]] || fail 'files were not copied'
[[ -e "$old" ]] || fail 'an old backup was deleted'
[[ -s "$DEST/.last-verified" ]] || fail 'the finished copy was not marked'
[[ ! -e "$DEST/$today.partial" && ! -e "$DEST/hourly" ]] || fail 'it copied unfinished or hourly files'
[[ -z "$(find "$DEST" -name '.sync.????????')" ]] || fail 'temporary files were left behind'
python3 - "$SRC/.offsite.json" "$today" <<'P' || fail 'the report is wrong'
import json, sys
report = json.load(open(sys.argv[1]))
assert report['newest'] == sys.argv[2] and report['count'] == 2 and report['bytes'] == 8 and report['at'].endswith('Z'), report
P

# A copy that changed since then is noticed, never replaced and not reported.
rm "$DEST/.last-verified" "$SRC/.offsite.json"
echo changed > "$DEST/$today"
must_fail 'a changed copy passed the check'
[[ "$(cat "$DEST/$today")" == changed && ! -e "$SRC/.offsite.json" ]] || fail 'a changed copy was replaced or reported'
rm "$DEST/$today"
touch "$work/damage"; must_fail 'a copy damaged on the way passed the check'; rm "$work/damage" "$DEST/$today"

# The copy counts even when the game host cannot be told.
touch "$work/no-report"; pull || fail 'a missing report failed the copy'; rm "$work/no-report"
grep -q 'could not report' "$work/log" && [[ -e "$DEST/.last-verified" ]] || fail 'a missing report was not noted'

# Without a recent backup on the game host, the run fails.
rm "$DEST/.last-verified"; mv "$SRC/$today" "$SRC/backup-20260102-041501.db.cms"
must_fail 'it accepted a game host without recent backups'

echo 'nano-backup-pull.test: ok'
