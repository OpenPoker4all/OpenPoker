# Production deployment (Dexter)

This directory contains the production stack for the play-money room at
**https://openplayers.live**. It is separate from the Mac-local desktop shell; the same
repository builds both.

## Current live deployment

| | |
|---|---|
| Site | https://openplayers.live and https://www.openplayers.live (dangg.live and www.dangg.live answer 301 to openplayers.live) |
| Host | Dexter — DigitalOcean FRA1, 2 vCPU / 8 GB, 96 GB disk |
| SSH alias | `dexter` (key-based; see `~/.ssh/config` on the Mac) |
| App path | `/home/Dexter1981/dangro` |
| Compose project | `dangro` → `dangro-game-1` |
| Image | `dangro-game:latest` |
| Port | `127.0.0.1:5198` only (public traffic enters via Traefik) |
| Database | `dangro_game-data` volume → `/data/ggpoker.db` (SQLite WAL) |
| Edge | Shared **Traefik v3** on the host, Let's Encrypt, HTTP→HTTPS |
| Docker network | `crawdbot-worker_default` (external) |
| Admin | Loopback + SSH tunnel only; no public admin hostname |
| Demo accounts | Disabled (`GGPOKER_SEED_DEMO=0`, `NODE_ENV=production`) |

Related runbooks:

- [`ALWAYS-ON.md`](ALWAYS-ON.md) — restart policy, watchdog, backups, uptime checks.
- [`DNS.md`](DNS.md) — DNS records, TLS and Traefik routing.
- [`MONITORING.md`](MONITORING.md) — monitoring checklist and incident rules.
- [`SCALE-PLAN.md`](SCALE-PLAN.md) — capacity planning beyond one SQLite writer.
- [`DEXTER-STAGING.md`](DEXTER-STAGING.md) — host-specific notes.
- [`edge/README.md`](edge/README.md) — Traefik + socket proxy: apply, verify and rollback.
- [`monitoring/README.md`](monitoring/README.md) — Prometheus scrape jobs, alert rules and the Grafana dashboard.

> Dexter also runs peer services (Grafana, Prometheus, Nomad, Postgres/Redis,
> Traefik). Never restart or reconfigure those as part of a OpenPlayers deploy; the
> disk is the main shared constraint (~18–22 GB free).

## How the host is laid out

The host copy is **not a git checkout** — it is a file copy of the repository.
Deploys copy changed source files from the Mac and rebuild the image:

```
~/dangro/
  app/            source (src/, server/, public/, package.json, pnpm-lock.yaml)
  deploy/         compose.yml, .env, backup.sh, keepalive.sh, docs
  backups/        nightly SQLite snapshots (also pulled by Nano)
```

The official extracted assets (`app/public/assets/*`) are intentionally gitignored.
They must exist on the host for the real table art; otherwise the build falls back to
CSS/brand placeholders.

## Deploying a change

From the Mac, after the change is merged to `main` and CI is green:

```bash
deploy/deploy.sh --dry-run      # list what would change on Dexter
deploy/deploy.sh --staging      # rehearse it on staging (or: --staging <sha>)
deploy/deploy.sh                # deploy origin/main (or: deploy/deploy.sh <sha>)
```

A release is refused until staging runs that exact commit, so open staging and look at the change
between the two commands. `--staging` also lists the switches that differ from the live site;
paid features stay off there on purpose. `--skip-rehearsal` is for an urgent fix, or when staging
itself is down. A deliberate rollback (`--allow-older`) needs no rehearsal. When staging moves to
another address, set `DANGG_STAGING_HEALTH_URL` on the operator's Mac.

The script:

1. verifies the commit and push CI against the public release source;
2. reads the commit the live site runs (`commit` in the health URL's JSON) and refuses a
   target that does not contain it, which means an older commit. Deploying the live
   commit again is allowed. See [the older-commit check](#the-older-commit-check);
3. uploads the committed archive to a private, per-run staging directory on the host;
   unchanged files can share disk blocks with the existing release via rsync hard links;
4. takes the host maintenance lock before tagging the rollback image or changing live
   files. It checks the installed watchdog against the operator's committed OpenPlayers
   version, and keeps that watchdog, lock file, backups and host configuration in place;
5. mirrors the release, builds it, and recreates the game service under the same lock;
6. from the rollout host, polls the configured public health URL until it reports the
   requested commit or the 180-second deadline expires. The lock is held throughout.
   The host needs Bash, util-linux `flock`, rsync, curl, and Python 3.

See [watchdog installation](ALWAYS-ON.md#watchdog) before the first locked rollout.
Dry runs do not take the lock or create host staging directories.

### Existing Club memberships

Before rollout, count accounts with multiple approved Clubs. Older renewals
could overwrite the last approval timestamp. Check those accounts against
retained approval and payment history when available. Do not invent historical
join dates. Where approval history is missing, the switcher uses the most
recent recorded approval update with organizer ID as a deterministic tie-breaker.
Renewals preserve that order going forward.

### Play Money audit rotation

Before switching, record the exact original format list and keep a rollback
image that supports **both** lists. Test the expanded value
`DANGG_PLAY_ROTATION_FORMATS=all,battle,target,pko` on both images with
a disposable copy. It selects the same 19 ordered presets as `audit` on
this release. Never put the new alias on a host with an older rollback image.

1. With new registrations paused, verify no active human play, direct bookings
   or outstanding satellite qualifications for slots that would change. Keep
   the existing schedule if any conflict exists. Let those events and their
   targets settle normally and retry in a later maintenance window. Never
   delete registrations or rewrite a target to force the change.
2. Stop the previous publisher under the maintenance lock. Set
   `DANGG_PLAY_ROTATION_FORMATS=all,battle,target,pko` in the host
   `deploy/.env` and recreate the game service with the tested image.
   Verify the effective variable in the new container. Check the committed schedule in
   `play_rotation_slots` joined to `tournaments`. Compare the next 48
   half-hour IDs, format keys and satellite bindings against the expected
   rotation before reopening registration. A deferred publication is not
   a successful change. The publisher retries on the next half hour.
3. Stop the game service under the maintenance lock before inspecting
   the database for rollback. Confirm the publisher is stopped so a retry
   cannot race this check. If the
   cutover transaction never committed, restore the original list. If it
   committed, keep the expanded list. Never infer the schedule from the
   environment alone. If uncertain, keep the current service in place until
   the committed schedule is established.
4. Recreate the service using the verified rollback image and selected
   setting. Recheck the effective configuration, all 48 slots, bindings,
   outstanding entries and health before restoring public access. Keep
   registration closed on a discrepancy.

Only use an image verified to support the committed schedule. If none is
   available, roll forward with a compatible build. Do not disable rotation
   or remove formats to make an incompatible image start. Doing so can
   strand entries and change prizes.

### The older-commit check

The host settings in `deploy/.env` are kept across rollouts, so an older commit can meet
a setting it does not understand and stop at startup. On 2026-12-10 that took the site
down for about seven minutes: an older commit was deployed over a host that already had
`DANGG_PLAY_ROTATION_FORMATS=all`. The script now stops such a deploy before anything is
uploaded, in a dry run too, and names both commits:

```
deploy: refusing, <target> is older than the live commit <live> (it does not contain it)
```

- When the health URL does not answer or names no commit, the site is taken to be down.
  The script prints a warning and goes on, because a deploy is how a site that is down
  gets fixed.
- A live commit that is not on public main cannot be compared. The script prints a
  warning and goes on.
- `--allow-older` is the override for a deliberate [rollback](#rollback) by commit.
- The live commit is read once, on the operator's Mac, before the upload. Two rollouts
  started in the same minutes are not put in order by this check, so tell the other
  operators before you start one.

Check what is running at any time:

```bash
curl -fsS https://openplayers.live/healthz   # → {"commit":"<sha>", ...}
```

Deployment takes seconds of downtime after a successful build. The service worker
serves navigation network-first, so browsers and installed apps pick up the new
bundle on the next launch/reload; hashed assets are immutable.


## Rollback

To the image that was live before a rollout, without a build:

```bash
ssh dexter 'cd ~/dangro/deploy && \
  docker tag dangro-game:rollback-<stamp> dangro-game:latest && \
  docker compose up -d game'
```

To an older CI-green commit of public main, with a build:

```bash
deploy/deploy.sh --dry-run --allow-older <sha>   # list what would change
deploy/deploy.sh --allow-older <sha>
```

`deploy.sh` refuses a commit older than the live one unless `--allow-older` is passed
(see [the older-commit check](#the-older-commit-check)). Before you pass it, check that
the older commit understands the settings now in `~/dangro/deploy/.env`, because a
rollback does not change them.

A build from before the Organizer free week (first released 2026-12-19) does not read the
`organizer_free_weeks` table. With `GGPOKER_USAGE_BILLING=enforce` such a build:

- charges the setup fees, table hours, edits and reschedules that a running free week
  waives, or refuses them when the organizer has no credit;
- counts the waived table hours already in the ledger as paid hours when it picks an
  organizer's hourly rate, so that rate is too low. This stays wrong after the week ends;
- skips the first-purchase welcome coupon of an organizer who subscribes during the free
  week, because the free week already makes the membership active.

Deploying the current build again restores the waivers. It does not undo a fee charged or
a coupon skipped in between. `deploy.sh --allow-older` and the rollback image do not run
any check for this, so run both queries on the live database first, and do not roll back
to such a build unless both return 0:

```sql
-- free weeks that are running now
SELECT COUNT(*) FROM organizer_free_weeks WHERE expires_at > strftime('%Y-%m-%dT%H:%M:%fZ','now');
-- waived table hours, which stay in the ledger after their week has ended
SELECT COUNT(*) FROM organizer_billing_ledger WHERE kind='cash_hour' AND json_extract(metadata,'$.free_week') IS NOT NULL;
```

If either returns more, fix the problem in a new build instead.

A build older than `8a5106cf` (released 2026-12-19, 22:11 UTC) also has no free-only
confirmation: the app marks an action the organizer confirmed as free, and billing refuses
it uncharged if the free week has ended by the time it arrives. An older build ignores
that mark. On such a build an action confirmed as free just before the week ends, or from
a page left open across its end, is charged without the paid question when the organizer
has paid access and credit. The earliest end of any free week is the answer to this query;
before that time a rollback to such a build cannot do this, and after it roll back only to
a build that contains `8a5106cf`:

```sql
SELECT MIN(expires_at) FROM organizer_free_weeks;
```

Alternatively restore the latest verified SQLite backup into the volume. Keep the
failed database for analysis before overwriting it.

## Backups

Nightly (04:15 UTC) via `backup.sh` using SQLite `VACUUM INTO`, encrypted to
`backup-recipient.pem` (`backups/backup-<stamp>.db.cms`), 14-day retention on Dexter;
Nano pulls the snapshots at 05:00 UTC with 30-day retention. Manual snapshot before an
upgrade:

```bash
ssh dexter 'cd ~/dangro/deploy && ./backup.sh'
```

Decrypt on the Mac with `tools/backup-decrypt.sh <file>.db.cms` (see `ALWAYS-ON.md`).

## Player password resets

A player with a recovery code (My Page → Account security) resets a forgotten password from the sign-in
page. Without one, confirm who they are, then use Admin → Users → reset password. A code works once, is
stored only as a hash, and is cancelled by any password change. Administrator and support accounts cannot
use one: reset those in Admin.

A player with a confirmed email address can also ask for a reset link there. It works once, for 30 minutes,
and any password change, lock or change of role or address cancels it. Only an address the player confirmed
(My Page → Account security) receives one. This is off until mail is set up:

1. Make a [Resend](https://resend.com) account and add the domain `openplayers.live`. Add the DNS records it
   shows in Cloudflare and leave the existing mail records in place.
2. Make an API key that may only send, and add it to `~/dangro/deploy/.env` as `RESEND_API_KEY`.
3. Restart with `docker compose up -d game`, confirm your own address in My Page and reset a test account.

At most 90 messages are sent in 24 hours, below the free account's 100 a day, and at most 36 of them are confirmations.
A reset by an administrator or with a recovery code removes the confirmed address, in case an intruder set it. Set `OPENPLAYERS_MAIL_DAILY_LIMIT`
for a paid account. The audit log shows `password_reset_link_sent` or `password_reset_link_failed` for each request.

## Admin access

Admin uses a separate TLS listener. The game port, including host loopback, refuses admin requests even with a valid admin session. Production without an operator TLS configuration disables admin access. The operator must present the pinned client certificate **and** log in as an application administrator. Root, administrators of Docker, and anyone who obtains the operator private key remain trusted.

Before a rollout, provision these files outside the repository under `/etc/dangg/operator-tls`:

- `server.key` and `server.pem`: the server key and matching certificate (including its chain), valid for `localhost` with server authentication. Trust the issuing CA in the operator's browser. Do not bypass certificate warnings.
- `operator.pem`: the operator’s **public**, dedicated self-signed client certificate with client authentication usage. Keep its private key in the operator’s personal keychain, never on the VM, in a shared browser profile, or in the repository. Only this leaf is admitted. Replace the pinned certificate and restart the game to revoke or rotate it.

Make the directory root-controlled and read-only to the game container; grant its runtime UID read access to the server key, not host users generally. Compose mounts this directory read-only. Missing or invalid TLS files prevent startup: stage them before enabling the new Compose config. The SSH host login and the application admin login remain separate.

From the operator's Mac, run `./deploy/open-admin-tunnel.sh <ssh-host>`. Open **https://localhost:5197**, choose the operator client identity and log in. Port 5198 remains available for game health checks. No public admin hostname or Traefik route is needed.

Rehearse locally before rollout: ordinary game traffic should still work. Public admin traffic should be refused by the edge; direct HTTP on the game port must return 403 even with an admin token. Through the TLS tunnel, missing or unrelated client keys must fail the handshake. With the operator key, signed-out admin requests return 401; signed-in admin requests return 200. A forwarded IP or another local OS account does not grant access.

### Support helpers

A support helper never gets a copy of the operator key. Each one has their own key, tied to their account:

- It works only with that account's login, and only while the account has a staff role. An administrator's login is refused on it.
- Cancelling it takes effect within a few seconds, closes that helper's open connections, and changes nobody else's key. No restart is needed.

Set up a helper:

1. In Admin, choose **Users → More → Make staff**, pick a role and when the access ends, and note the helper's user ID.
2. The helper runs `./deploy/staff-key.sh create <user-id>` on their own computer, opens the `.p12` file to import it into their keychain, then deletes the `.p12` and `.key` files. They send you only the `.pem` file.
3. Check with the helper that the fingerprint matches, then run `./deploy/staff-key.sh add <ssh-host> <user-id> <file.pem>`.
4. Give the helper a tunnel that can reach only the admin port. Never share your own SSH login: it controls the whole server. Set this up once on the server:

   ```bash
   sudo useradd --system --create-home --shell /usr/sbin/nologin openplayers-support
   ```

   Save this as `/etc/ssh/sshd_config.d/60-openplayers-support.conf`, run `sudo sshd -t`, and reload SSH only if that prints nothing. Keep your current SSH session open until a new one works.

   ```text
   Match User openplayers-support
       AuthenticationMethods publickey
       AuthorizedKeysFile /etc/ssh/openplayers-support.keys
       AllowTcpForwarding local
       PermitOpen 127.0.0.1:5197
       AllowStreamLocalForwarding no
       AllowAgentForwarding no
       X11Forwarding no
       PermitTunnel no
       PermitTTY no
       ForceCommand /usr/sbin/nologin
   Match all
   ```

   Put one line per helper in `/etc/ssh/openplayers-support.keys` (owned by root, mode 644): `restrict,port-forwarding ssh-ed25519 AAAA... helper-name`. The rules must be in the SSH configuration: a key line alone does not stop a helper from opening ports on the server.

   The helper then runs `ssh -N -L 127.0.0.1:5197:127.0.0.1:5197 openplayers-support@<ssh-host>`, trusts the server's CA certificate (public file only) and opens **https://localhost:5197**.

`./deploy/staff-key.sh list <ssh-host>` shows the installed keys and when they expire. To end access, run `./deploy/staff-key.sh cancel <ssh-host> <user-id>`, choose **Team → Change → Take access away** in Admin, and delete the helper's line from `/etc/ssh/openplayers-support.keys`. Removing that line does not end a tunnel that is already open, but the cancelled key no longer works through it.

Staging mounts the same directory, where the same user ID can be a different account. That account still needs its own login and the support role on staging.

## Environment (`deploy/.env`)

| Key | Purpose |
|---|---|
| `DOMAIN` | Public domain used by the edge (`openplayers.live`) |
| `GGPOKER_PUBLIC_ORIGIN` | Allowed public origin (`https://openplayers.live`) |
| `GGPOKER_ALLOWED_HOSTS` | Additional host allowlist entries |
| `GGPOKER_TRUST_PROXY` | Set to 1 to enable forwarding from the exact peers listed below. |
| `GGPOKER_TRUSTED_PROXY_IPS` | Comma-separated literal proxy peer IPs; default empty. Pin the immediate Traefik peer and any trusted intermediate proxies before rollout. Each must append its observed peer or replace the header with a verified client address. Missing trust groups public rate limits under the socket peer and blocks forwarded admin requests. |
| `GGPOKER_REGISTER_LIMIT_PER_HOUR` | Accounts one client IP may create per hour (default 5) |
| `GGPOKER_LOGIN_IP_LIMIT` | Failed sign-ins one client IP may make per 15 minutes, across all accounts (default 30) |
| `GGPOKER_ADMIN_ALLOW` | Development-only IP filter when operator TLS is not configured; cannot open the production game port |
| `GGPOKER_ADMIN_PASSWORD` | Admin password (required, ≥16 chars) |
| `GGPOKER_SEED_DEMO` | `0` in production (no demo/guest accounts) |
| `NODE_ENV` | `production` |
| `PORT` | `5198` |
| `GGPOKER_BIND` | Bind address inside the container |

Keep `.env` out of git. Rotate the admin password and the DigitalOcean API token after
any provisioning work.

## Desktop client in remote mode

The signed desktop app can use the live server instead of starting a local one:

```bash
GGPOKER_SERVER_URL=https://openplayers.live \
  "$HOME/Applications/OpenPlayers.app/Contents/MacOS/GGPokerClone"
```

In remote mode the Electron shell does not spawn a local server and its CSP is limited
to the configured HTTPS/WSS origin. Admin should still use the tunnel.

## Security notes

- Keep admin on the loopback SSH tunnel; never publish `/api/admin`.
- Use the DigitalOcean Cloud Firewall as well as UFW — Docker publishes ports outside
  UFW's default rules.
- Play money only for this phase. Selling chips for real money requires payment
  integration, terms, age/geolocation checks and legal review first.

## License and corresponding source

Use `deploy/deploy.sh` to publish a CI-green commit with its full `GIT_SHA`.
The login source link and `version.json` identify that commit; `/legal/LICENSE` and
`/legal/MIT-legacy.txt` preserve the current and historical terms, with dependency
notices at `/legal/THIRD-PARTY-NOTICES.txt`. The rollout script passes the public repository it checked for ancestry and green CI.
For a direct Compose build, set `SOURCE_REPOSITORY` in the build environment.
Use the repository containing the exact `GIT_SHA`; confirm intended recipients can open
that commit. The image build refuses an unset repository and checks the bundled source
link and notices. It does not verify remote access or publish source.
See [licensing](../docs/LICENSING.md) for source obligations and archive builds.

### Optional owner service waiver

With enforced billing, set `OWNER_SERVICE_WAIVER_USER_ID` to the verified numeric
ID of one existing platform administrator. Leave it unset to disable. Restart
after changing it. The waiver covers Organizer and Creator access, Squeeze 3D
and first-party hosting fees. It creates no cash, chips, service credits,
welcome gifts or third-party licenses. Paid records keep their original dates.
A renewal due while covered stops without a debit. Review renewal preferences
when removing coverage. Startup logs the waiver in audit_log and waived hosting
fees have zero-value ledger entries with owner_waiver and waived_cents metadata.
Authentication, operator certificates and publisher approval remain required.
