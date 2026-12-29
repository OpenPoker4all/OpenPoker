#!/bin/bash
# nano-backup-pull.sh — runs on Nano, copies the encrypted database backups from the game host.
#
# Losing the game host must not lose the data. Every run compares each backup the game host still has with
# its copy, by checksum. An existing copy is never replaced and never deleted: a damaged or emptied game host
# cannot reach the older copies. That also means the disk fills up slowly; see "Off-host backups" in
# ALWAYS-ON.md.
#
# Settings, from the backup account's crontab. The first three are required:
#   DANGGRO_HOST       user@private-address of the game host
#   DANGGRO_SRC_UUID   filesystem UUID of the game host's backup disk
#   DANGGRO_DEST_UUID  filesystem UUID of the disk that holds the copies here
#   DANGGRO_SRC, DANGGRO_DEST, DANGGRO_KEY   when they differ from the defaults below
set -euo pipefail
umask 077
host="${DANGGRO_HOST:?Configure the private SSH destination in the backup account crontab}"
src_uuid="${DANGGRO_SRC_UUID:?Configure the UUID of the game host backup disk}"
dest_uuid="${DANGGRO_DEST_UUID:?Configure the UUID of the disk that holds the copies}"
src="${DANGGRO_SRC:-/home/Dexter1981/dangro/deploy/backups}"
src="${src%/}"
dest="${DANGGRO_DEST:-$HOME/dangro-backups}"
key="${DANGGRO_KEY:-$HOME/.ssh/id_ed25519_github}"
reserve=1073741824 # Bytes that stay free on this disk.
ssh_options=(-i "$key" -o IdentitiesOnly=yes -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15)
stop() { echo "FAILED $1"; exit 1; }

echo "$(date -Is) starting verified pull"
# Without its disk, the folder is an empty one on the system disk.
mountpoint -q "$dest" || stop 'the backup disk is not mounted'
cd "$dest"
[[ "$(findmnt -no UUID -T .)" == "$dest_uuid" ]] || stop 'another disk is mounted for the copies'
exec 9>.sync.lock
flock -n 9 || stop 'another pull is running'
tmp="$(mktemp -d .sync.XXXXXXXX)"
clean_up() {
  local result=$?
  if ((result)); then echo "$(date -Is) FAILED $result"; fi
  rm -f "$tmp/manifest" "$tmp/missing"
  rmdir "$tmp"
}
trap clean_up EXIT

# Size, checksum and name of every finished backup. The hourly ones stay on the game host.
ssh "${ssh_options[@]}" "$host" "set -e; cd $(printf '%q' "$src"); mountpoint -q .
  test \"\$(findmnt -no UUID -T .)\" = $(printf '%q' "$src_uuid")
  for f in *.cms; do
    test -f \"\$f\" && test ! -L \"\$f\" || exit 1
    echo \"\$(stat -c %s \"\$f\") \$(ionice -c3 nice -n19 sha256sum \"\$f\")\"
  done" > "$tmp/manifest"

need=0; count=0; fresh=0
oldest_fresh="$(date -u -d '2 days ago' +%Y%m%d)"
: > "$tmp/missing"
while read -r size hash file; do
  [[ $size =~ ^[1-9][0-9]*$ && $hash =~ ^[0-9a-f]{64}$ && $file =~ ^[a-zA-Z0-9_-]+[.](db[.])?cms$ && ! -L $file ]] ||
    stop 'the game host listed an unexpected file'
  if [[ ! -e $file ]]; then
    need=$((need + size)); echo "$file" >> "$tmp/missing"
  fi
  if [[ $file =~ ^backup-([0-9]{8})-[0-9]{6}[.]db[.]cms$ && ${BASH_REMATCH[1]} > $oldest_fresh ]]; then fresh=1; fi
  count=$((count + 1))
done < "$tmp/manifest"
((count > 0)) || stop 'the game host has no backups'
free="$(df -B1 --output=avail . | tail -1)"
((free > need + reserve)) || stop "not enough space for $need bytes plus the reserve"

rsync -rt --ignore-existing --bwlimit=32000 --files-from="$tmp/missing" -e "ssh ${ssh_options[*]}" "$host:$src/" ./
sync -f .
awk '{print $2 "  " $3}' "$tmp/manifest" | ionice -c3 nice -n19 sha256sum --quiet -c -
((fresh)) || stop 'the game host has no recent daily backup'
mv "$tmp/manifest" .last-verified # health_alert.py reads the time of this file.
echo "$(date -Is) ok: $count source files verified, $(wc -l < "$tmp/missing") added, $need bytes transferred"
df -h . | tail -1

# Tell the game host, whose admin shows it. The copy is done and verified, so a failure here is only noted.
report() {
  local newest total bytes
  newest="$(find . -maxdepth 1 -name 'backup-*.db.cms' -printf '%f\n' | sort | tail -1)"
  total="$(find . -maxdepth 1 -name 'backup-*.db*' -type f | wc -l)"
  bytes="$(find . -maxdepth 1 -name 'backup-*.db*' -type f -printf '%s\n' | awk '{sum += $1} END {printf "%.0f", sum}')"
  printf '{"at":"%s","newest":"%s","count":%s,"bytes":%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$newest" "$total" "$bytes" |
    ssh "${ssh_options[@]}" "$host" "cd $(printf '%q' "$src") && cat > .offsite.json.tmp && mv .offsite.json.tmp .offsite.json"
}
report || echo "$(date -Is) could not report the copy to the game host"
