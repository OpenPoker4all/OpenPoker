> **OpenPlayers private development repository.** Shared platform changes are developed
> and tested here, then submitted as selected commits to public OpenPoker.
> [Development and approval workflow](docs/DEVELOPMENT-WORKFLOW.md).
> Production releases come from approved OpenPoker main commits; this repository
> does not automatically deploy to OpenPlayers.live.

# OpenPoker & OpenPlayers.live

**Open-source poker, slots, and club software (`AGPL-3.0-only`) with 100% free Play Money, Founding Marketplace Plugins (`DansiDanutz`, `NervixPay`, `Nervix World`), and isolated Organizer Cash Chips — official hosted platform at [OpenPlayers.live](https://openplayers.live).**

- **Anyone can clone `OpenPoker`** and test every poker format, slot game, casino engine, and newly merged plugin in **Play Money mode** with zero real money.
- **Creators** build plugins, slots, themes, and integrations, test them in Play Money, get merged to `OpenPoker:main`, and earn **directly via NervixPay** (minus 20% platform royalty deducted from prepaid Creator Credits, with automatic pause/resume on low credits).
- **Organizers** activate monthly membership, receive their **Organizer Card**, install Marketplace plugins, mint **immutable Table IDs** (`$2` edit → new ID), run **First-Card-Dealt** hourly cash tables and **per-player metered** tournaments, and operate isolated **Cash Chips** with `2%–5%` rake burn and custom display units (`PTS`, `USD`, `EUR`, `RON`).

### Watch: OpenPoker in 60 seconds

[![Watch "Who Owns the Table?", OpenPoker in 60 seconds, on YouTube](https://i.ytimg.com/vi/X2RLSVUiIIM/hqdefault.jpg)](https://youtu.be/X2RLSVUiIIM)

**[Who Owns the Table?](https://youtu.be/X2RLSVUiIIM)** Open your own poker club, under your own name.
We built it, and we want your feedback: [tell us what's missing](https://github.com/OpenPoker4all/OpenPoker/issues).
Images are AI-generated and the narration is an AI version of the founder's voice. 18+.

### Documentation Hub

| Audience | Guide | What You'll Learn |
| :--- | :--- | :--- |
| **Platform** | [OpenPlayers.live Overview](docs/OPENPLAYERS.md) | 4-ledger architecture, 2-layer revenue machine, legal boundaries & ecosystem stack |
| **Open Source** | [OpenPoker Open-Source Guide](docs/OPENPOKER-OPENSOURCE.md) | 3-command Play Money sandbox, Tier 1/2/3 plugin SDK, AGPL-3.0 & PR-to-Marketplace flow |
| **Players** | [For Players](docs/FOR-PLAYERS.md) | Free Play Money poker & slots, joining Organizer Clubs, Cash Chips & Nervix World salon |
| **Creators** | [For Creators](docs/FOR-CREATORS.md) | Build plugins, connect NervixPay, direct payouts, 20% royalty credits & auto-pause/resume |
| **Organizers** | [For Organizers](docs/FOR-ORGANIZERS.md) | Organizer Card, immutable Table IDs, First-Card-Dealt billing, Cash Chips & rake burn |
| **Marketplace** | [Marketplace & Founding Plugins](docs/MARKETPLACE-GUIDE.md) | Founding Creators (`DansiDanutz`, `NervixPay`, `Nervix World`), launch plugins & pricing matrix |

The existing Git history, authorship and license notices remain part of the project.
Independent operators can build on OpenPoker under its [software license](docs/LICENSING.md)
and use their own service identity; see the [brand policy](TRADEMARKS.md).

[![CI](https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml)

> **Separate balances.** Free demo balances have no cash value. Optional paid organizer
> services use separate service credits and organizer-specific Cash Chips; external player
> payments and buybacks are the organizer's responsibility. Paid features default off.
> Not affiliated
> with GGPoker. See [licensing](docs/LICENSING.md) for AGPL-3.0-only, retained MIT
> rights, third-party notices and the limits of the asset provenance review.

---

**Contributors:** Build it. Test it. Get approved. Earn when customers pay to use
your plugin or customisation. Local testing is free; paid marketplace offers need
publisher approval and commercial setup. See [how development and approval work](docs/DEVELOPMENT-WORKFLOW.md).

## Contents

- [Live service](#live-service)
- [Quick start](#quick-start)
- [Accounts and access](#accounts-and-access)
- [Feature tour](#feature-tour)
- [Architecture](#architecture)
- [Repository layout](#repository-layout)
- [Development](#development)
- [CI and release flow](#ci-and-release-flow)
- [Deployment and operations](#deployment-and-operations)
- [Security model](#security-model)
- [Historical research](#historical-research)
- [Documentation index](#documentation-index)
- [Scope and limitations](#scope-and-limitations)

---

## Live service

This section documents the existing OpenPlayers.live deployment of OpenPoker. Its domain,
branding, desktop app name and operational identifiers belong to that implementation.

| | |
|---|---|
| **Site** | https://openplayers.live (and https://www.openplayers.live) |
| **Health** | `GET https://openplayers.live/healthz` → `{"ok":true,…}` |
| **Host** | DigitalOcean droplet **Dexter**, 2 vCPU / 8 GB, Frankfurt |
| **Runtime** | Docker Compose project `dangro` → `dangro-game-1`, bound to `127.0.0.1:5198` |
| **TLS / edge** | Shared Traefik v3 on the host, Let's Encrypt certificates, HTTP→HTTPS redirect |
| **Data** | SQLite on the `dangro_game-data` volume |
| **Admin** | Private SSH tunnel only: `ssh -N -L 5198:127.0.0.1:5198 dexter`, then http://127.0.0.1:5198 |
| **Always-on** | Container restart policy, boot-time Docker, `/healthz` watchdog (cron, 2 min), nightly SQLite backup, off-host copies on Nano |

Operational detail lives in [`deploy/README.md`](deploy/README.md),
[`deploy/ALWAYS-ON.md`](deploy/ALWAYS-ON.md), [`deploy/DNS.md`](deploy/DNS.md) and
[`deploy/MONITORING.md`](deploy/MONITORING.md).

The public repository ships source, committed OpenPlayers assets and generation tools.
`tools/setup_assets.sh` regenerates supported asset categories; supplied artwork and
voice takes are committed inputs. Proprietary client extraction is not required.

---

## Quick start

Requirements: **Node 26+**, **pnpm 10.32.1** (the CI version). The OpenPoker CLI
provides setup, diagnostics and the free contributor sandbox:

```bash
node openpoker.mjs doctor
node openpoker.mjs setup
node openpoker.mjs sandbox
```

Run these from the repository root. Open the URL printed in the terminal; Ctrl+C
stops the sandbox and removes its temporary Play Money data. Browser edits hot-reload;
restart after server edits. See [the CLI guide](docs/CLI.md) for the optional
`openpoker` shortcut, test/build commands and Windows via WSL instructions.

### Web client + game server (development)

```bash
cd app
pnpm install
pnpm dev            # Vite on :5199, API + WebSocket on :5198
```

Open http://localhost:5199. The Vite dev server proxies `/api` and `/ws` to the game
server, and the service worker is not registered in dev.

```bash
pnpm build          # production bundle → app/dist
pnpm start          # serve app/dist + API on :5198
pnpm test           # server test suite
pnpm smoke          # read-only smoke test against a running server
```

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

---

## Accounts and access

Local/development installs seed demo accounts (production does not — see below):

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

---

## Feature tour

### Lobby
- Frameless macOS window with the client's title bar, traffic lights, online counter and
  icon strip.
- Original POKER / TOURNAMENTS / SLOTS / CASINO header pills and Bad Beat Jackpot ticker.
- Game tabs built from the client's tab artwork: **Home, All-in or Fold, Rush & Cash,
  Hold'em, PLO/PLO5/PLO6, Short Deck, Spin & Gold, Mystery Battle Royale**.
- Promotional carousel (Flipout banner), live lobby chat, notifications, guest browsing.
- Cash-game table list with stake/seat/speed filters, search, favourites, sortable
  columns, animated mini-table preview, buy-in range, Join/Open, Table View / Group View.
- On phones the list scrolls with momentum and a single tap opens the buy-in sheet.

### Poker tables
- Server-authoritative No-Limit Hold'em engine: blinds, antes, betting rounds, min-raise
  rules, all-in and side pots, showdown, split pots, hand evaluation, dealer button,
  turn timers and time banks.
- Variants: **Hold'em, PLO/PLO5/PLO6 (2+3 rule), Short Deck (36 cards), All-in or Fold,
  Rush & Cash, Spin & Gold SNG, Mystery Battle Royale**.
- Bot opponents with Monte-Carlo equity fill empty seats; stacks persist across hands.
- Buy-in modal (min/max, percentage presets, seat choice), cash-out on leave, rebuy and
  auto-rebuy, spectating, private tables and bomb pots (admin/host options).
- Bet sizing with presets, a slider, a number field and **− / +** steppers (one big blind
  per press); Enter bets the amount on screen, optionally with **Always confirm**.
- A cash-table bust holds the next hand for about ten seconds and offers a **Reload**
  prompt with a live countdown; reloading deals as soon as everyone is ready.
- The chip pile in the middle of the felt decomposes the pot into native-style 1/5/25/100
  big-blind denominations with per-column caps, so every betting round visibly adds money.
- **Chip Shuffle**: the table menu plays the reference clone's native shuffle sprite (with
  its Up/Combine sounds) over the pot for everyone at the table.
- **Show one card or both** after the hand: tap hole cards, press Show (or Show all), and
  the table sees exactly those cards; folded players cannot show.
- **Showdown sequencing**: revealed hands turn in seat order before the win badge and pot
  move; anticipatory Fold/Check-Fold/Check/Call use the native reserved-action artwork.
- **Native turn clock** on the acting player, and a table that fits portrait phones
  (390×844), landscape phones (844×390) and tablets (768×1024) without overflow.
- **Versioned builds with forced updates**: every deploy has a numeric build id and the
  client refuses to run a stale build (it clears caches and reloads, or blocks with an
  Update required screen). The version is shown in the login footer and the table menu.
- **Platform console**: the admin **Platform** section shows the live server process,
  WebSocket connections, tables, tournament rooms and SQLite storage, with a JSON download.
  `GET /api/admin/platform` and `/api/admin/tournaments/live` are admin-only and read-only.
- **Welcome and login**: the Poker Lounge design with the lounge hero art on desktop and a
  full-width mobile hero, account/password fields with show-hide, remember me (saved
  credentials), guest play, language menu and terms/privacy dialogs. Every fresh app open
  starts at login, and pressing Log in verifies the build and updates before entering.
- **Card Squeeze**: optional peel of your hole cards on a fresh deal, using the reference
  clone's native 61-frame compositor for Hold'em and PLO4/5/6 (wheel, hover, drag or Open;
  actions lock until revealed; reconnects skip it).
- **Table menu**: sit out next hand, rebuy and auto-rebuy, rabbit hunt, shuffle chips, card animation
  (deal/flip/slide/off), button layout (bottom/side/floating), straddle, auto-muck,
  run it twice, four-colour deck, animation toggle, hand history, table settings and the
  official FX preview.
- Rake (5%, capped) on cash pots; tournaments and Spin & Gold are rake-free.
- Player notes, friends list, four-colour deck, animations, all-in flash, hand-strength
  label, win overlay, chip/card animations, rabbit hunt, sit-out, table chat and emotes,
  hand-history link, ten table themes.
- Multiple humans can join the same table from different devices; bots fill the rest.
- **Spectating**: watch any live table from the lobby (**Watch**) or any running tournament
  (**Watch live**) without taking a seat. A watcher sees the public hand, board, stacks and
  results, never live hole cards, and cannot bet, change table options or rabbit-hunt;
  watching a table never adds bots or starts a hand. If the watched tournament table breaks,
  the view follows the field to the next flight.

### Tournaments
- Seeded tournament list with buy-in, guaranteed prize pool, entrants, status and filters.
- Detail view with overview, blind structure and prize table; registration/unregistration
  debits and refunds through the ledger.
- Playable events: 6-max tables, starting stack, blind levels on a real clock, late
  registration, eliminations, top-3 payouts and a winner presentation.
- **Live multi-table events.** The seating engine (`app/server/tournament.js`) plans flights,
  balancing moves and table breaks with chip conservation, and the tournament room
  (`app/server/tournament-room.js`) drives it against the live tables:
  - humans fill flight 1 before flight 2 opens, and a bot steps aside for a human;
  - finish places and payouts are computed across the whole field (a 20-player event
    pays 20th … 1st, not 6th … 1st);
  - players are never pulled out of a running hand: balancing and breaks wait for an
    idle seat, run every 2 s, and move the stack and connection state with the player;
  - a moved player gets a `table_move` event and the table view follows automatically;
    a stale flight link redirects to their real table;
  - every flight shares one blind level and clock, and a flight opened later starts on
    the current level;
  - unregistration is checked against every flight.
- Private host tournaments with invite links; Spin & Gold with a prize wheel.

### Casino and slots
- Slots (5×3, 10 paylines, server-authoritative payouts), roulette (single-zero, full bet
  set), blackjack (3:2, hidden dealer card), baccarat, Dragon Tiger, Sic Bo, Crash and
  Prop Bet markets with server-side settlement.

### Cashier, rewards and profile
- USD / P$ / T$ / Gem balances, deposit/withdraw, payment methods, full transaction
  ledger and bonus offers.
- Daily freebie, GGPass, 10-step reward track, daily missions, Fish Buffet wheel,
  leaderboards, VIP benefits, Ocean Rewards gem store, GG Care, Honeymoon.
- Hand history with filters and replay, My Page hub, profile stats, avatar picker,
  nickname change, security settings, responsible-gaming limits.
- Identity verification submission and review.

### Settings
Language (20 locales), sound channels and volume, animations, run-it-twice, auto-muck,
four-colour deck, time bank, table themes, card backs/fronts and room backgrounds,
betting shortcuts, stack display, auto top-up, hotkeys, **Betting controls** (mouse-wheel
direction, big/small-blind step, Enter Always/Never confirm) and password/session
management.

### Admin console (`#/admin`)
Dashboard (users, hands, tables, tournaments, live tables, turnover, jackpot, online,
recent transactions), user management (balances, credit/debit, ban, reset password,
delete), cash-table and tournament editors, promotions/banners, missions, game settings,
branding uploads, verification review, CSV exports, transaction ledger, audit log and
lobby announcements.

---

## Architecture

```
Browser / installed PWA ──┐
Desktop shell (Electron) ─┼── HTTPS/WSS ── Traefik ── game container (:5198)
Other players ────────────┘                           │
                                                      ├─ HTTP API (JSON)
                                                      ├─ WebSocket rooms per table
                                                      └─ SQLite (node:sqlite)
```

- **Client** — React 19 + TypeScript, Vite build, hash-based router in `src/App.tsx`.
  The app store (`src/lib/store.tsx`) owns session, route, toasts, install state and the
  first-launch gate; pages under `src/pages/` cover lobby, tables, tournaments, cashier,
  rewards, casino, profile, admin and the install/welcome/reconnect screens.
- **Server** — `app/server/index.js` is the HTTP API, WebSocket hub, static host and
  game supervisor; `table.js` is the table state machine; `poker.js` handles decks,
  shuffles and hand evaluation; `db.js` owns the SQLite schema, seeding, sessions and
  ledger; `security.js`/`validate.js` handle origin checks and input validation.
- **Realtime** — each open table page opens a WebSocket to `/ws` and sends
  `join_table`; the server can carry several tables on one socket. Clients send
  `action`, `chat`, `emote`, `option`, `rebuy`, `sit_out`, `rabbit`, `timebank` and
  `ping`; the server pushes every state change, and the client turns events into sounds
  and animations.
- **Persistence** — SQLite in WAL mode. Tables include `users`, `sessions`, `tables`,
  `hands`, `transactions`, `tournaments`, `tourney_regs`, `missions`, `banners`,
  `settings`, `audit_log`, `chat_messages`, `direct_messages`, `friends`,
  `friend_requests`, `player_notes`, `elo_ratings`, `elo_history`, `reports`,
  `verifications`, `brand_assets`, `bonus_claims`, `daily_claims`, `player_claims`,
  `table_mutes`, `notification_reads`, `user_settings`.
- **Money** — every balance change goes through the ledger helpers inside a SQLite
  transaction; cash-game pots are raked, tournament pots are not. Play money has no
  cash value.
- **Desktop** — `app/electron/main.cjs` supervises the local server, enforces a single
  instance and applies a strict CSP; `preload.cjs` bridges window controls. The packaged
  app is `~/Applications/OpenPlayers.app`.
- **Phone** — a PWA shell (manifest + service worker + safe-area handling) that installs
  from the same client. Navigation is network-first, hashed assets cache-first, API and
  WebSocket traffic never cached.
- **Edge** — Traefik terminates TLS and routes `openplayers.live`/`www.openplayers.live` to the
  loopback-bound container. A watchdog restarts a hung container; backups run nightly on
  the host and are pulled to a second droplet.

Deeper detail — request flow, data model, table protocol, invariants and failure modes —
is in [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md).

---

## Repository layout

```
app/
  src/                 React client (pages, components, store, API, game helpers)
  server/              HTTP API, WebSocket hub, table engine, SQLite, tests
  electron/            Desktop shell (main/preload) and CSP
  public/              Brand assets, manifest, service worker, PWA icons, ruffle
  dist/                Production client build (generated)
deploy/                Docker Compose, Traefik labels, DNS, backups, watchdog
docs/                  Architecture, CI, releases, designs, audits, reviews
research/              Reverse-engineering evidence and decoded client assets (local)
tools/                 Asset extraction, ATF decoding, UI automation and packaging
package_app.sh         Build, sign and relaunch the desktop app
```

---

## Development

```bash
cd app
pnpm install         # dependencies
pnpm dev             # Vite + API/WebSocket
pnpm sandbox         # Full app with disposable Play Money data; billing and payments off
pnpm test            # node --test server/*.test.js (155 tests)
pnpm exec tsc --noEmit -p tsconfig.json
pnpm build           # production client
pnpm smoke           # read-only API smoke test (needs a running server)
```

Useful environment variables:

| Variable | Purpose |
|---|---|
| `PORT` | Game server port (default 5198) |
| `GGPOKER_DATA` | SQLite/data directory |
| `GGPOKER_DEV` | Development mode (allows Vite origin) |
| `GGPOKER_SEED_DEMO` | Seed demo/guest accounts (on unless `0`; always off in production) |
| `GGPOKER_ADMIN_PASSWORD` | Admin password (≥16 chars in production) |
| `GGPOKER_ADMIN_ALLOW` | CIDR allowlist for admin endpoints. If unset in production, only direct loopback is admitted by default (verified forwarded loopback also matches) |
| `GGPOKER_PUBLIC_ORIGIN` / `GGPOKER_ALLOWED_HOSTS` | Origin/host allowlists |
| `GGPOKER_BIND` | Bind address (default `127.0.0.1`) |
| `GGPOKER_DISCONNECT_GRACE_MS` | Seat hold after a dropped connection |
| `GGPOKER_TRUST_PROXY` | Set to 1 to enable forwarding from the exact peers listed below. |
| `GGPOKER_TRUSTED_PROXY_IPS` | Comma-separated literal proxy peer IPs; default empty. Pin the immediate Traefik peer and any trusted intermediate proxies before rollout. Each must append its observed peer or replace the header with a verified client address. Missing trust groups public rate limits under the socket peer and blocks forwarded admin requests. |
| `GGPOKER_REGISTER_LIMIT_PER_HOUR` | Accounts one client IP may create per hour (default 5) |
| `GGPOKER_LOGIN_IP_LIMIT` | Failed sign-ins one client IP may make per 15 minutes, across all accounts (default 30) |
| `GGPOKER_SERVER_URL` | Desktop shell: use a remote server instead of starting one |

Desktop development: `pnpm dev` plus `GGPOKER_DEV=1 pnpm desktop:dev`.

---

## CI and release flow

Every push to `main` and every pull request runs the **CI** workflow
(`.github/workflows/ci.yml`):

| Job | What it runs |
|---|---|
| **Server tests** | `node --test server/*.test.js` (155 tests) |
| **Typecheck and build** | `tsc --noEmit`, then `vite build` |

The required `protect-main` policy for `main` requires both checks and blocks
force-pushes and branch deletion. Verify this policy after transferring repository
ownership; source-only imports and standalone copies need their own repository settings.
Changes land through a pull request
(`git switch -c …`, push, `gh pr create`, `gh pr checks --watch`, `gh pr merge --squash`).
Full detail: [`docs/CI.md`](docs/CI.md).

Recent history is recorded in [`CHANGELOG.md`](CHANGELOG.md).

---

## Deployment and operations

Production is the Docker Compose stack in [`deploy/`](deploy/):

```bash
# on Dexter, from ~/dangro/deploy
cp .env.example .env       # DOMAIN, GGPOKER_PUBLIC_ORIGIN, admin allowlist/password
docker compose build game
docker compose up -d game
curl -fsS https://openplayers.live/healthz
```

- `game` runs the production image (Node 26, pnpm build → `dist`, server + SQLite) bound
  to `127.0.0.1:5198`; Traefik owns 80/443 and routes the domain.
- `deploy/deploy.sh` ships the committed assets and exact source revision; never sync
  private extracted resources into a public build. See [licensing](docs/LICENSING.md).
- Backups: nightly `VACUUM INTO` via `deploy/backup.sh`, pulled off-host to Nano.
- Always-on: restart policy + boot-time Docker, `/healthz` watchdog every 2 minutes with
  a 5-minute cooldown, external uptime checks from Nano, Let's Encrypt auto-renewal.
- Roll back by redeploying the previous image or restoring the latest verified backup;
  keep the failed database for analysis.

See [`deploy/README.md`](deploy/README.md), [`deploy/ALWAYS-ON.md`](deploy/ALWAYS-ON.md),
[`deploy/DNS.md`](deploy/DNS.md) and [`deploy/MONITORING.md`](deploy/MONITORING.md).
Scale planning lives in [`deploy/SCALE-PLAN.md`](deploy/SCALE-PLAN.md).

---

## Security model

- Passwords hashed with **scrypt** (per-user salt); sessions are opaque bearer tokens
  stored in SQLite with per-device revoke and password-change invalidation.
- Origin and host allowlists on every request; strict security headers and a CSP for
  HTML; request-body size caps; rate limiting on auth and sensitive endpoints.
- Admin API restricted to an allowlist (loopback/tunnel by default); no public admin
  hostname.
- Server-authoritative game outcomes; the client never sets balances, cards or winners.
- Service-credit funding and organiser buybacks record independently verified payment
  evidence; OpenPoker does not execute player payouts. Identity verification remains a
  demo surface, not production KYC. See [the economy contract](docs/ROADMAP.md).
- Extracted third-party art/audio stay out of the public repository.

---

## Historical research

See [product naming and retained compatibility identifiers](docs/NAMING.md).

Historical research context follows; this is not the current asset setup workflow.
The current app uses committed assets and `tools/original-assets/` generators.

The installed client is an **Adobe AIR/Flash application**:

- `/Applications/GGPoker.app` is a thin NCF launcher; the real client lives in
  `~/Library/Application Support/com.nsuslab.ncf.launcher.live.ggpcom/` (`Loader/GGPoker.app`
  and `Game/51/IronDesktop.swf`, AIR SDK 51).
- `string_table.json` provides 11,632 localised UI keys; `Game/assets/` ships ~1.4 GB of
  PNGs/atlases, MP3s, Spine animations and bitmap fonts.
- The SWF was decompiled with **JPEXS FFDec 26.4** into 8,694 ActionScript classes.
- Sprite atlases were sliced with the TexturePacker JSON; Stage3D **ATF** textures were
  decoded with a custom DXT5 decoder (`tools/atf_decode.py`).
- The client's Roboto / Roboto Condensed fonts and 73 table/lobby sounds were exported.

The evidence trail, file inventory and commands are in
[`research/REVERSE_ENGINEERING.md`](research/REVERSE_ENGINEERING.md). Generate current
OpenPlayers assets with `bash tools/setup_assets.sh`; this does not extract the old client.

---

## Documentation index

| Document | What it covers |
|---|---|
| [`docs/ROADMAP.md`](docs/ROADMAP.md) | Product order: phases, steps, acceptance gates and current status |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Components, request flow, data model, table protocol |
| [`docs/MARKETPLACE.md`](docs/MARKETPLACE.md) | Public marketplace, catalog, access requests and private owner administration |
| [`docs/BUSINESS.md`](docs/BUSINESS.md) | How the ecosystem makes money: memberships, 20% marketplace royalty, zero-custody creator payouts |
| [`docs/CLA.md`](docs/CLA.md) | Contributor License Agreement: keep your copyright, preserve commercial relicensing |
| [`docs/TRADEMARK.md`](docs/TRADEMARK.md) | OpenPoker and OpenPlayers name/logo policy for forks and services |
| [`docs/CONTRIBUTOR_SANDBOX.md`](docs/CONTRIBUTOR_SANDBOX.md) | Free local browser/server development, Play Money trials and reviewed GitHub contribution releases |
| [`docs/MARKETPLACE_IMPLEMENTATION.md`](docs/MARKETPLACE_IMPLEMENTATION.md) | Organizer plugins, publisher economics, payment ledger, implementation and rollout |
| [`docs/GAMINGO.md`](docs/GAMINGO.md) | Gamingo organizer product, balance boundaries, readiness API and pending supplier integration |
| [`docs/CI.md`](docs/CI.md) | CI workflow, required checks, branch protection, PR flow |
| [`docs/RELEASE.md`](docs/RELEASE.md) | Release checklist, verified surfaces, known gaps |
| [`CHANGELOG.md`](CHANGELOG.md) | Dated history of shipped work |
| [`deploy/README.md`](deploy/README.md) | Production deployment and rollback |
| [`deploy/ALWAYS-ON.md`](deploy/ALWAYS-ON.md) | Restart policy, watchdog, backups, uptime checks |
| [`deploy/DNS.md`](deploy/DNS.md) | DNS records, TLS, Traefik routing |
| [`deploy/MONITORING.md`](deploy/MONITORING.md) | Monitoring checklist and incident rules |
| [`deploy/SCALE-PLAN.md`](deploy/SCALE-PLAN.md) | Capacity planning beyond one SQLite writer |
| [`docs/designs/`](docs/designs/) | Design-of-record, parity backlog, reviews |
| [`docs/designs/replica-gap-analysis.md`](docs/designs/replica-gap-analysis.md) | Consolidated replica gap analysis and build plan |
| [`docs/audits/`](docs/audits/) | 2026-11-11 full client audit |

---

## Scope and limitations

- Independent play-money implementation with OpenPlayers assets; historical client research
  informed interaction design. Server-driven content (player
  counts, promotion copy, schedules) is seeded and editable in the admin console.
- Bots are intentionally imperfect and play for play chips only.
- No real-money payments, KYC or account connectivity; play money has no cash value.
- Multi-table tournaments run live: flights, field-wide places, balancing and table breaks
  are wired and covered by unit and HTTP/WebSocket tests. Still open: absent registrants are
  seated when they open the event rather than pushed into a table at the scheduled start, and
  only the top three places pay (the native client pays more places). The native background
  catalogue is not complete.
- SQLite is a single writer: suitable for a small play-money launch, not thousands of
  concurrent players (see the scale plan).

## License

[AGPL-3.0-only](LICENSE) for versions containing this transition, with retained
[historical MIT rights](LICENSES/MIT-legacy.txt) and [third-party notices](THIRD-PARTY-NOTICES.txt).
Read [licensing and source access](docs/LICENSING.md), [contribution/DCO rules](CONTRIBUTING.md)
and the [brand policy](TRADEMARKS.md). The login footer links the source of the running build.
