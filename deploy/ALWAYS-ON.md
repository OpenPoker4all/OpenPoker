# Always-on operation (Dexter)

How `openplayers.live` stays reachable, and how to check it. Everything here runs on
the DigitalOcean droplet `Dexter`; the Mac is not part of the serving path.

## Layers of protection

| Layer | Mechanism | Survives |
| --- | --- | --- |
| Container crash | `restart: unless-stopped` in `compose.yml` | process exit, OOM kill |
| Host reboot | `docker` service enabled at boot + restart policy | reboot |
| Hung app (process alive, not answering) | `keepalive.sh` via cron every 2 min | deadlock, stuck event loop |
| Data loss | `backup.sh` via cron at 04:15 UTC, keeps 14 days | bad deploy, corruption |
| Loss of the droplet | `nano-backup-pull.sh` on Nano, 05:00 UTC, kept without a limit | host loss, disk failure |
| Droplet / route / certificate outage | `nano-uptime-check.sh` on Nano every 5 min → Discord | anything Dexter cannot report itself |
| TLS expiry | Let's Encrypt through Traefik, auto-renewed | certificate expiry |
| DNS | `openplayers.live` (Cloudflare) and the legacy address `dangg.live` (Namecheap) → the allocated droplet IPv4 | — |

The watchdog only helps while Dexter is alive. The last two rows run on the
**other** droplet, so they still notice when Dexter is unreachable.

Docker's own healthcheck (`/healthz`, every 30s) only *marks* a container
unhealthy — it does **not** restart it. That gap is why the watchdog exists.

## Watchdog

`keepalive.sh` probes the app over loopback. If `/healthz` is not 200 it runs
`docker compose restart game`, waits 20s and probes again. It has a 5-minute
cooldown so a genuinely broken build does not get restarted in a tight loop, and
it keeps `keepalive.log` bounded at ~1 MiB.

Deploy and keepalive both take an exclusive, nonblocking `flock` on
`deploy/.maintenance.lock` on the game host. Keepalive skips a busy lock **before**
probing or updating its cooldown. It holds the lock through any restart and follow-up
probe. Deploy refuses a busy lock; retry after the watchdog or other rollout exits.
Never remove or replace the lock file: the kernel releases the lock on exit.

### First upgrade from the old watchdog

Run the block below in **Bash on the operator Mac**, from the reviewed OpenPlayers checkout
you will use for rollout. Use the same Dexter deploy account that owns the watchdog
cron entry. Schedule a quiet window: no deploys, manual watchdog runs, or crontab
edits until the upgrade finishes. This procedure installs the watchdog only; it
does not invoke the watchdog, restart the game, or deploy the app.

It stages the committed script without changing the running one. It then pauses
only the documented cron entry, waits a full two-minute schedule interval plus a
margin for cron to reload, and checks for any surviving old process. Pausing cron
alone does **not** stop a run already in progress.

```bash
set -euo pipefail
candidate=$(git rev-parse HEAD:deploy/keepalive.sh)
digest=$(git cat-file blob "$candidate" | shasum -a 256 | awk '{print $1}')
stage=$(ssh dexter 'umask 077; mktemp -d "$HOME/dangro/deploy/.watchdog-upgrade.XXXXXXXX"')
printf 'Upgrade files and crontab backup: %s\n' "$stage"
git cat-file blob "$candidate" | ssh dexter "cat > '$stage/keepalive.new'"

ssh dexter "bash -s -- '$stage' '$digest'" <<'UPGRADE'
set -euo pipefail
umask 077
cd "$1"
watchdog="$HOME/dangro/deploy/keepalive.sh"
entry="*/2 * * * * $watchdog >/dev/null 2>&1"
printf '%s  keepalive.new\n' "$2" | sha256sum -c -
bash -n keepalive.new
grep -Fq 'exec 9>>.maintenance.lock' keepalive.new
grep -Fq 'flock -n -E 75 9' keepalive.new
cp -p "$watchdog" keepalive.old

# 1. Pause exactly one existing entry. Leave backups and unrelated jobs intact.
crontab -l > cron.before
awk -v entry="$entry" '$0 == entry { print "# paused for watchdog upgrade: " $0; n++; next }
  !/^[[:space:]]*#/ && /keepalive[.]sh/ { unexpected=1 }
  { print } END { if (n != 1 || unexpected) exit 1 }' cron.before > cron.paused
crontab -l | cmp -s - cron.before
crontab cron.paused
crontab -l | cmp -s - cron.paused

# 2. Drain; do not kill a watchdog in the middle of a restart or recovery probe.
sleep 125
deadline=$((SECONDS + 120))
while :; do
  status=0
  pgrep -a -u "$(id -u)" -f '(^|[ /])[k]eepalive[.]sh([[:space:]]|$)' || status=$?
  case "$status" in
    1) break ;;                  # no matching watchdog
    0) ;;                        # still running; wait and check again
    *) exit "$status" ;;         # process check failed; leave cron paused
  esac
  (( SECONDS < deadline )) || { echo 'Old watchdog still running; cron remains paused.' >&2; exit 1; }
  sleep 2
done

# 3. Install on the same filesystem, by atomic rename, and verify installed bytes.
chmod 0755 keepalive.new
mv -f keepalive.new "$watchdog"
printf '%s  %s\n' "$2" "$watchdog" | sha256sum -c -

# 4. Restore the exact original schedule only if nobody edited it while paused.
crontab -l | cmp -s - cron.paused
crontab cron.before
crontab -l | cmp -s - cron.before
echo 'Lock-aware watchdog installed; original cron schedule verified.'
UPGRADE
```

If the schedule differs from the example, inspect it before proceeding; do not add
a second watchdog entry. If interrupted after pausing, inspect the current crontab
and the saved files in the printed directory. Complete the drain and verify the
installed script before re-enabling. If unrelated cron entries changed, use
`crontab -e` to restore **only** the paused line instead of loading the old backup.
Keep these private recovery files until the upgrade has been verified.

On the next rollout, a scheduled watchdog skips before its first probe whenever
deploy holds the lock, including during startup health checks. Do not remove the
lock file or trigger a live restart to test installation.

The reference deploy-user schedule is:

```cron
*/2 * * * * /home/Dexter1981/dangro/deploy/keepalive.sh >/dev/null 2>&1
0 * * * * cd /home/Dexter1981/dangro/deploy && ./backup.sh --hourly >> backups/backup.log 2>&1
15 4 * * * cd /home/Dexter1981/dangro/deploy && ./backup.sh >> backups/backup.log 2>&1
```

The hourly ring lives in `backups/hourly/` with 24-hour retention (each snapshot is about
75 MB compressed) and stays on Dexter: it
covers a bad deploy or corruption, where the host is still alive. The nightly copy is the
long-tail, off-host one that Nano pulls, so data loss windows are an hour for mistakes and a
day for losing the droplet.

Both entries are installed on Dexter as of 2026-11-11.

## Off-host backups (Nano)

Dexter snapshots the database nightly. Nano pulls those snapshots so a lost
droplet does not mean lost data.

On a new backup host, first mount the disk for the copies and create the folder on it. The script does not
create it, so that a missing disk never leads to a folder in the wrong place:

```bash
ssh nano 'mkdir -p ~/dangro-backups && chmod 700 ~/dangro-backups'
```

Copy the script, and add the entry to the crontab of the backup account. The three settings are required;
without them the script stops, and the late-copy alert follows.

```bash
scp deploy/nano-backup-pull.sh nano:~/dangro-backup-pull.sh.new
ssh nano 'cp -p ~/dangro-backup-pull.sh ~/dangro-backup-pull.sh.before; chmod 700 ~/dangro-backup-pull.sh.new && mv ~/dangro-backup-pull.sh.new ~/dangro-backup-pull.sh'
```

```cron
0 5 * * * DANGGRO_HOST=<user@private-address> DANGGRO_SRC_UUID=<uuid> DANGGRO_DEST_UUID=<uuid> /home/Nano1981/dangro-backup-pull.sh >> /home/Nano1981/dangro-backup-pull.log 2>&1
```

`findmnt -no UUID -T <folder>` prints the UUID, on Dexter for `~/dangro/deploy/backups` and on Nano for
`~/dangro-backups`. The check keeps a missing or swapped disk from passing as a backup.

Every run compares each backup that Dexter still has with its copy, by checksum, and reports the result to
Dexter, where the admin's Backups page shows it. **Nano never deletes or replaces a copy**; Dexter keeps 14 days. The disk on
Nano therefore fills up, and the pull stops with less than 1 GiB to spare. Watch the free space the log
prints, and decide which old copies may go before that.
`backup.sh` also removes the snapshot it leaves in the live data volume, so the only
copies are in `deploy/backups/` and on Nano. It authenticates with
Nano's existing key, which is trusted by Dexter's `authorized_keys`, and connects over the
tailnet, so no public SSH exception is needed for backups.
The hourly ring in `backups/hourly/` is deliberately excluded from the pull: it only covers
mistakes while Dexter is alive, and mirroring 24 snapshots a day off-host would need its own
retention.

Snapshots are compressed with gzip, then encrypted (`backup-<stamp>.db.cms`, OpenSSL CMS, RSA-OAEP + AES-256-GCM)
to `deploy/backup-recipient.pem`. The private key exists only on the Mac (Keychain item
"DanGG backup private key", plus `~/.config/dangg/backup-key.pem`), so neither droplet
can read the backups it holds. **Losing that key makes every backup unreadable**: keep the
Keychain synced or exported to a second safe place.

Restore: on the Mac, `tools/backup-decrypt.sh backup-<stamp>.db.cms` (decrypts, decompresses and runs
`PRAGMA integrity_check`), copy the `.db` into the `game-data` volume as `ggpoker.db`
and restart the container.

## External monitoring (Nano)

Dexter's watchdog cannot report its own death. Nano checks the public endpoint
every 5 minutes and alerts on **state changes only**, so a long outage does not
spam the channel:

```bash
scp deploy/nano-uptime-check.sh nano:~/danggro-uptime-check.sh
ssh nano 'chmod +x ~/danggro-uptime-check.sh'
```

```cron
*/5 * * * * /home/Nano1981/danggro-uptime-check.sh >/dev/null 2>&1
```

The Discord webhook is read at runtime from the host's existing
`~/droplet-discord-alert.sh` rather than copied into this repo.

## Discord alerts

`health_alert.py` sends a message when a problem starts, once a day while it lasts, and once when
everything is well again. It uses the webhook already on each host. If it cannot save what it has
sent, it alerts again rather than staying silent.

| Host | Reports |
| --- | --- |
| Dexter (`server`) | a daily integrity check that found problems or has not finished in 26 hours; a daily backup older than 26 hours; an hourly backup older than 3 hours; a backup disk over 85% |
| Nano (`offsite`) | an off-site copy not verified in the last 26 hours, or no backup there newer than 26 hours |

A deploy puts the script on Dexter. Copy it to Nano with
`scp deploy/health_alert.py nano:~/openplayers-health-alert.py`, then add one line per host:

```cron
# Dexter
20 * * * * /usr/bin/python3 /home/Dexter1981/dangro/deploy/health_alert.py server >> /home/Dexter1981/dangro/logs/health-alert.log 2>&1
# Nano
20 * * * * /usr/bin/python3 /home/Nano1981/openplayers-health-alert.py offsite >> /home/Nano1981/openplayers-health-alert.log 2>&1
```

The daily check writes `~/dangro/logs/daily-audit.log` from this Dexter entry:

```cron
30 4 * * * docker exec dangro-game-1 node /app/tools/daily-integrity-audit.mjs --json >> /home/Dexter1981/dangro/logs/daily-audit.log 2>&1
```

Add `--dry-run` to see what would be sent.

## Releases and backups in the admin

The admin's Releases and Backups pages show what `host_helper.py` reports, and can ask it for four
things: back up now, test a restore, apply a restore that is already queued, and go back one release.
The game container cannot do any of these itself. It leaves a request in `/data/host/request.json`,
and the helper checks it before it acts. The last two wait ten minutes, or until a second
administrator approves them.

A deploy puts the script on the host. Then add one line for the deploy user, and the same line with
`staging` in the staging folder:

```cron
* * * * * /usr/bin/python3 /home/Dexter1981/dangro/deploy/host_helper.py production >> /home/Dexter1981/dangro/logs/host-helper.log 2>&1
```

- `deploy.sh` writes every rollout to `deploy/releases.jsonl` and keeps its image as
  `dangro-game:release-<commit>`. Going back works from the first rollout made this way.
- Once a week, between 03:00 and 04:00 UTC, the helper starts the site on a copy of the database, in a
  container without a network, and removes both afterwards. It needs free disk space of four times the
  database.
- `nano-backup-pull.sh` reports each finished off-site copy. Until it does, the page says that the other
  server has not reported.
- The server cannot open the encrypted backups. Run `tools/backup-restore-test.sh` on the Mac to prove
  that the newest one can be opened; the result appears on the Backups page.

Rehearse a rollback and a restore on staging before relying on them.

## Checking it

```bash
# from the host
ssh dexter 'curl -fsS http://127.0.0.1:5198/healthz && docker compose -f ~/dangro/deploy/compose.yml ps'

# from anywhere
curl -fsS https://openplayers.live/healthz

# what the watchdog has been doing
ssh dexter 'tail -20 ~/dangro/deploy/keepalive.log'

# backups
ssh dexter 'ls -lh ~/dangro/deploy/backups | tail -5'
```

## Verified on 2026-11-11

- `docker stop dangro-game-1` → `/healthz` unreachable → `keepalive.sh`
  restarted the container → `/healthz` 200 again in ~20s.
- `backup.sh` produced a consistent 228 KB snapshot (`VACUUM INTO`, so it is
  safe while the server is running).
- `nano-backup-pull.sh` copied that snapshot to Nano (232 KB on arrival).
- Uptime check: healthy run exits 0 and records `200`; a simulated unreachable
  endpoint logged `ALERT DOWN` and flipped state to `000`; a simulated recovery
  logged `ALERT RECOVERED`.
- The Discord webhook accepted a labelled test message (HTTP 204).
- Certificate valid to 2027-02-09, issued by Let's Encrypt.

## Restore drill (2026-11-12)

Run from the Mac against the **off-host** copy, as after losing Dexter:

1. `scp nano:~/dangro-backups/<newest>.db.cms .` (488 KB, 1 s).
2. `DANGG_BACKUP_KEY=/nonexistent tools/backup-decrypt.sh <file> data/ggpoker.db`: key taken
   from the Keychain only; `integrity_check` ok, 7 users, 148 tables (1 s).
3. `GGPOKER_DATA=$PWD/data PORT=5299 node app/server/index.js` at the deployed commit:
   `/healthz` 200 with all 15 rooms recovered.
4. Registered a new account and signed in against the restored data (users 7 → 8).

Total: about **21 seconds** from fetch to a working sign-in. The decrypted copy was deleted
afterwards. To restore production, stop `game`, copy the checked `ggpoker.db` into the
`dangro_game-data` volume (keep the failed database), and start `game` again.

Repeat the drill after any change to `backup.sh`, the key, or the database schema.

## Known risk: disk headroom

Dexter sat at ~85% disk in early November and at 74–75% after the 2026-11-12 cleanup, while also running Grafana,
Prometheus, Nomad, Postgres/Redis and a crawler. A full disk takes the site down
in a way no watchdog can fix. Keep an eye on `df -h /` and prune old backups if
it drops further.

Longer term, this host was never sized for the game server — see the fleet
assessment in `deploy/README.md` for the dedicated-host recommendation.


## Disk headroom (Docker)

The 96 GB droplet can fill with repeated build cache. `deploy/prune-docker.sh`
uses Docker Buildx's native least-recently-used cache pruning: target at most 2 GB
of cache, target at least 20 GB free, and reserve 1 GB of cache. Only unused cache
not accessed for at least one hour is eligible. Recent/in-use records and layers
shared with retained images may prevent reaching the targets; this is not a hard
filesystem quota. Builds may take longer when discarded cache must be regenerated.

The script never removes images, containers, volumes, databases or backups.

Old release images are removed by `host_helper.py`, once a rollout has succeeded. It keeps the
images of the three newest releases of that site, the image named by the newest `rollback-` tag,
and every image a container uses. It only touches the `release-` and `rollback-` names that a
rollout creates, never forces a removal, and a failure is reported without failing the release.
To keep an older version on the host, give its image a name of your own
(`docker tag dangro-game:release-<commit> dangro-game:keep-<reason>`). To go back further than
three releases, deploy the commit again with `deploy.sh --allow-older`.
Docker failures remain visible and return nonzero, rather than being suppressed.

Replace the existing weekly entry in Dexter1981's crontab with this single hourly
entry (do not add a second cleanup scheduler). `flock` prevents overlapping scheduled
runs; output goes to the host's rotated system logs instead of an unbounded prune.log.
No Docker daemon restart or application deployment is required.

```cron
17 * * * * /usr/bin/flock -n /home/Dexter1981/dangro/deploy/prune-docker.lock /home/Dexter1981/dangro/deploy/prune-docker.sh 2>&1 | /usr/bin/logger -t dangg-docker-cache
```

Before installation, back up the current script and crontab. Verify a manual run as
Dexter1981, inspect `journalctl -t dangg-docker-cache`, compare running container IDs,
volume names, rollback tags and backup checksums, and check `/healthz` afterward.
A cron pipeline's logger status does not prove cleanup succeeded: inspect its output
for Docker errors. Persistent low space requires reviewing other storage consumers;
never add volume/image pruning to this cache job.

Requires the installed Buildx options `--max-used-space`, `--min-free-space` and
`--reserved-space`; see [Docker's reference](https://docs.docker.com/reference/cli/docker/buildx/prune/).

The admin **Platform** section shows `Disk free` / used percent (the container overlay is
backed by the host root filesystem), so pressure is visible before a deploy fails.


## Tournament recovery soak

`node tools/tournament-soak.mjs --cycles 2 --rooms 3` starts disposable servers on random
ports with temporary databases, creates three two-player events, waits for a settled-hand snapshot,
`SIGKILL`s the server once after every room has a settled snapshot, restarts it on the same
data directory and asserts that every room, both players and the original table id come
back. Use `--rooms N` to raise the room count (`1` by default). Run it after changing
`tournament-room.js`, restart recovery or the tournament scheduler; it never touches the
production database or the 5197/5198 servers. Exit code 1 means at least one cycle failed.


## External health warnings

`GET https://openplayers.live/healthz` is public and returns a compact operational summary:

```json
{"ok":true,"service":"dangro-game","version":"1.1.0","build":"20261112132310",
 "uptimeSec":1234,"rooms":{"total":13,"stale":0},
 "disk":{"usedPct":82,"freeBytes":19327352832},"warnings":[]}
```

`warnings` contains `N stale tournament room(s)` (a room with players and no settled-hand
snapshot for five minutes) and `disk N% used` (at 80% or more, `DISK_WARN_PCT`). The Nano watchdog
(`deploy/nano-uptime-check.sh`) reads the body and sends a Discord alert when the warning
text changes, in addition to its down/recovered alerts. It needs `python3` on Nano for the
JSON parse; without it the uptime check still runs and warning alerts are skipped.
