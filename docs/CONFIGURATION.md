# Configuration and local accounts

## Environment variables

The `GGPOKER_*` prefix is a retained compatibility name; see [naming](NAMING.md).
Production values belong in `deploy/.env`, which is never committed. Start from
[`deploy/.env.example`](../deploy/.env.example).

| Variable | Purpose |
|---|---|
| `PORT` | Game server port (default 5198) |
| `GGPOKER_DATA` | SQLite/data directory |
| `GGPOKER_DEV` | Development mode (allows Vite origin) |
| `GGPOKER_SEED_DEMO` | Seed demo/guest accounts (on unless `0`; always off in production) |
| `GGPOKER_ADMIN_PASSWORD` | Admin password (≥16 chars in production) |
| `GGPOKER_ADMIN_ALLOW` | CIDR allowlist for admin endpoints. If unset in production, only direct loopback is admitted by default (verified forwarded loopback also matches) |
| `GGPOKER_PUBLIC_ORIGIN` / `GGPOKER_ALLOWED_HOSTS` | Origin/host allowlists |
| `GGPOKER_EMBED_ORIGIN` | One https origin that may show the hub's pages inside its own, such as `https://world.nervixpay.live`. Empty (the default) means no website may. Only the `GGPOKER_PUBLIC_ORIGIN` address can be shown, never the operator, club or creator addresses. Inside the frame visitors play as guests; logging in and signing up open in a new tab. That website can steer clicks in the frame, so name only one you trust |
| `GGPOKER_BIND` | Bind address (default `127.0.0.1`) |
| `GGPOKER_DISCONNECT_GRACE_MS` | Seat hold after a dropped connection |
| `GGPOKER_TRUST_PROXY` | Set to 1 to enable forwarding from the exact peers listed below. |
| `GGPOKER_TRUSTED_PROXY_IPS` | Comma-separated literal proxy peer IPs; default empty. Pin the immediate Traefik peer and any trusted intermediate proxies before rollout. Each must append its observed peer or replace the header with a verified client address. Missing trust groups public rate limits under the socket peer and blocks forwarded admin requests. |
| (built in) | API requests: 300 per 10 seconds for a signed-in player, 300 for the visitors of one network together, 1,500 for one network in all. More get HTTP 429 with `Retry-After`. Direct loopback requests are not counted, and neither are forwarded requests from a proxy that is not trusted |
| `GGPOKER_REGISTER_LIMIT_PER_HOUR` | Accounts one client IP may create per hour (default 5) |
| `GGPOKER_LOGIN_IP_LIMIT` | Failed sign-ins one client IP may make per 15 minutes, across all accounts (default 30) |
| `GGPOKER_MAC_APP_URL` | Download address of your Mac app (`https`, ends in `.dmg`). Browsers on a Mac then see *Get the app* on the sign-in page; unset shows nothing. Build one with [desktop/README.md](../desktop/README.md) |
| `GGPOKER_SERVER_URL` | Desktop shell: use a remote server instead of starting one |

## Accounts

Local/development installs seed demo accounts (production does not; see below):

| Account | Password | Notes |
|---|---|---|
| `DansiDanutz` | `ggpoker` | demo player, $10,000 play balance, VIP 5 — shown by *Use demo account* |
| `admin` | `admin123` | full admin console (`#/admin`) |
| `guest` | `guest` | guest account |

**Production:** `GGPOKER_SEED_DEMO=0` and `NODE_ENV=production` mean no demo or guest
rows are created; the login screen only offers **Create account** and **Play as guest**
(browse/spectate). New accounts receive the welcome bonus automatically. The admin
password comes from `GGPOKER_ADMIN_PASSWORD` (minimum 16 characters, required on first
production start); only allowlisted loopback/tunnel addresses may reach the admin API.

These demo passwords are public. Never enable demo accounts on a reachable server.

## Desktop and phone clients

### Desktop app (Electron)

```bash
./package_app.sh    # quit the desktop app first; build, package, sign and relaunch ~/Applications/OpenPlayers.app
```

The app starts its own local server on `127.0.0.1:5198` and opens a frameless,
resizable window (default 1200×961, minimum 360×640) with the same client. It is
signed with the OpenPlayers Developer ID. Packaging stops if signing or verification fails. For local development without the signing identity, run `./package_app.sh --local-adhoc`; do not distribute that build.

`GGPOKER_SERVER_URL=https://openplayers.live` makes the desktop shell load the live server
instead of starting a local one; admin access stays on the private tunnel.

### Phone app (installable PWA)

A new account created **on a phone** lands on the **Download App** step instead of the
lobby:

- **Android / Chrome** — *Download App* opens Chrome's native install prompt. If the
  prompt is unavailable (other browser, dismissed, no service worker yet) the screen
  shows the manual path: **⋮ → Install app / Add to Home screen**.
- **iPhone / iPad** — Safari has no install API, so *Download App* reveals
  **Share → Add to Home Screen** and a confirmation button.
- **Continue in browser** is always available and remembered; desktop sign-ups skip the
  step, and launching from the home-screen icon skips it too.

The installable shell is `app/public/manifest.webmanifest`, `app/public/sw.js` and the
icons in `app/public/pwa/`. The service worker registers only in production builds,
never caches `/api` or `/ws`, and drops old hashed assets on activation.

**Installed-app first launch:** opening from the home-screen icon restores the saved
session straight into the lobby (one-time welcome sheet), insets the layout by the
device safe areas, and shows a retry screen — not a logout — when the server is
unreachable.

For desktop development, run `pnpm dev`, then `GGPOKER_DEV=1 pnpm desktop:dev` in a
second terminal.
