#!/bin/bash
# Consistent, compressed and encrypted SQLite backup from the running game container.
# Run from the deploy/ directory.
#
# Snapshots are compressed with gzip, then encrypted with OpenSSL CMS (RSA-OAEP + AES-256-GCM) to backup-recipient.pem.
# The matching private key lives only on the operator's Mac (macOS Keychain item
# "DanGG backup private key" and ~/.config/dangg/backup-key.pem); decrypt with
# tools/backup-decrypt.sh, which also reads the uncompressed backups made before 2026-12-26.
# The name stays backup-<stamp>.db.cms: Nano's pull and the freshness alert match on it.
# Neither droplet can read the backups it stores.
set -euo pipefail
cd "$(dirname "$0")"
STAMP="$(date +%Y%m%d-%H%M%S)"
RECIPIENT="backup-recipient.pem"

# --hourly keeps a short, dense ring for "oops" recovery (bad deploy, corruption) while the
# daily run stays the long-tail copy that Nano pulls off-host. Hourly copies
# are kept for 24 hours only (David, 2026-12-05): three days of uncompressed ones filled the disk.
if [[ "${1:-}" == "--hourly" ]]; then
  OUT_DIR="backups/hourly"
  RETENTION_MINUTES=$((24 * 60))
else
  OUT_DIR="backups"
  RETENTION_MINUTES=$((14 * 24 * 60))
fi
SNAPSHOT="${OUT_DIR}/backup-${STAMP}.db"
mkdir -p "$OUT_DIR"
# This run's own file in the data volume: the admin can ask for a backup while the daily one runs.
INSIDE="/data/backup-${STAMP}-$$.db"
clean_volume() { docker compose exec -T game rm -f "$INSIDE" || echo "backup: could not remove $INSIDE" >&2; }
trap clean_volume EXIT

docker compose exec -T game node --input-type=module -e "
import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('/data/ggpoker.db');
db.exec(\"VACUUM INTO '${INSIDE}'\");
db.close();
"

# Read it through the container. "compose cp" would copy a link as a link, and the steps below would then
# follow it to a file of the host.
(umask 077; docker compose exec -T game cat "$INSIDE" > "$SNAPSHOT")

# The snapshot is now outside the container; remove it from the live data volume, with any that an
# interrupted run left there, so plaintext copies do not pile up.
clean_volume
trap - EXIT
docker compose exec -T game find /data -maxdepth 1 -name 'backup-*.db' -mmin +180 -delete ||
  echo 'backup: could not remove old snapshots from the data volume' >&2 # This backup must still be encrypted.

if [[ ! -s "$RECIPIENT" ]]; then
  # Keep the plaintext snapshot rather than lose the backup, but fail so the log and cron
  # mail show it: a missing certificate must be fixed, not ignored.
  echo "backup: $RECIPIENT missing; kept UNENCRYPTED $SNAPSHOT" >&2
  exit 1
fi
# Write under another name first, so an interrupted run never leaves a cut-off file that looks finished.
PARTIAL="${SNAPSHOT}.partial"
trap 'rm -f "$PARTIAL"' EXIT
nice -n 19 gzip -6 -c "$SNAPSHOT" | openssl cms -encrypt -binary -aes-256-gcm -recip "$RECIPIENT" \
  -keyopt rsa_padding_mode:oaep -outform DER -out "$PARTIAL"
chmod 600 "$PARTIAL"
mv "$PARTIAL" "${SNAPSHOT}.cms"
rm -f "$SNAPSHOT"
ls -lh "${SNAPSHOT}.cms"

# Keep two weeks of daily backups (24 hours of hourly ones); off-host copies handle longer
# retention. Minutes, not -mtime days: find rounds -mtime down, which kept a day extra.
find "$OUT_DIR" -maxdepth 1 -name 'backup-*.db*' -type f -mmin +"$RETENTION_MINUTES" -delete
