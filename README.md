<h1 align="center">OpenPoker</h1>

<p align="center"><b>Open-source poker, slots and club platform.</b><br>
Play free, run your own club, or build for one.</p>

<p align="center">
  <a href="https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml"><img src="https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI status"></a>
  <a href="https://github.com/OpenPoker4all/OpenPoker/releases/latest"><img src="https://img.shields.io/github/v/release/OpenPoker4all/OpenPoker?color=c9962f" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg" alt="License: AGPL-3.0-only"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/pull_requests-welcome-2e8b57.svg" alt="Pull requests welcome"></a>
</p>

<p align="center">
  <a href="https://openplayers.live"><b>Play now</b></a> ·
  <a href="#quick-start">Run it locally</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="SUPPORT.md">Get help</a>
</p>

<p align="center">
  <a href="https://openplayers.live"><img src="docs/images/hero.webp" alt="A Hold'em hand on the flop, on the desktop app and on a phone"></a>
</p>

OpenPoker is an open-source poker, slots and club platform. It includes the game server,
the web and phone client, and the macOS desktop app. Everything can be played with free
Play Money.

**[OpenPlayers.live](https://openplayers.live)** is the official hosted service built on
OpenPoker. Play there, or run your own copy.

- **Poker:** Hold'em, PLO 4/5/6, Short Deck and All-in or Fold cash tables, multi-table
  tournaments, Spin and Mystery Battle Royale.
- **Casino:** slots, roulette, blackjack, baccarat, Dragon Tiger, Sic Bo and Crash.
- **Clubs:** organizers run their own tables and events with club-only Cash Chips.
- **Plugins:** creators build games, themes and tools, and submit them for review.
- **Fair by design:** the server deals every card and settles every bet; the client never
  decides an outcome.

See the [feature tour](docs/FEATURES.md) for the full list.

## Watch: OpenPoker in 60 seconds

[![Watch "Who Owns the Table?", OpenPoker in 60 seconds, on YouTube](https://i.ytimg.com/vi/X2RLSVUiIIM/hqdefault.jpg)](https://youtu.be/X2RLSVUiIIM)

**[Who Owns the Table?](https://youtu.be/X2RLSVUiIIM)** Open your own poker club, under your own name.
We built it, and we want your feedback: [tell us what's missing](https://github.com/OpenPoker4all/OpenPoker/issues).
Images are AI-generated and the narration is an AI version of the founder's voice. 18+.

## See it in action

| Lobby | Tournaments |
| --- | --- |
| ![Lobby with Hold'em stakes and a live table preview](docs/images/lobby.webp) | ![Tournament list with buy-ins, prizes and filters](docs/images/tournaments.webp) |
| **Hold'em** | **Pot-Limit Omaha** |
| ![Hold'em table on the flop with bet sizes and Fold, Check and Bet buttons](docs/images/table.webp) | ![Omaha table with four hole cards on the flop](docs/images/omaha-table.webp) |
| **Slots** | **Roulette** |
| ![Olympus Gold slot with five reels and a Spin button](docs/images/slots.webp) | ![Roulette wheel, betting board and chips](docs/images/roulette.webp) |
| **Casino** | **Club directory** |
| ![Casino with table games and slots](docs/images/casino.webp) | ![Directory where players find an organizer's club](docs/images/organizers.webp) |

The same account works on a phone, in the browser or as an installed app.

![Phone lobby, poker table and tournament list](docs/images/phones.webp)

All screenshots use local demo data.

## Organizers, creators and the marketplace

Players can play free without any of this. OpenPlayers.live adds three connected parts for people
who want to run a club or build for one.

### Organizers run clubs

An organizer gets a club page, approves members, and hosts private cash tables, tournaments and
Spin & Go games. Each club has its own Cash Chips, which work only in that club. Membership is
$9 a month, and the app shows each hosting fee before you confirm.
**[Read the organizer guide](docs/FOR-ORGANIZERS.md)**

![Organizer workspace with club overview, members, games, transfers and payments](docs/images/organizer-workspace.webp)

### Creators build plugins

A creator builds a game, theme or tool, tests it free with Play Money, and opens a pull request.
Contributing is free. An official listing needs a $9 a month Creator membership and a review.
Creators who sell a plugin are paid directly by the organizer; OpenPlayers takes a 20% commission.
**[Read the creator guide](docs/FOR-CREATORS.md)**

![Creator Studio with plugin submission and release requirements](docs/images/creator-workspace.webp)

### The marketplace connects them

Organizers browse reviewed plugins and services, see who made each one and what it costs, and
choose what to add to their club. Browsing is free, and sending a request does not charge anyone.
**[Read the marketplace guide](docs/MARKETPLACE-GUIDE.md)**

![Marketplace catalog with organizer tools and extensions](docs/images/marketplace.webp)

## Quick start

You need [Node.js 26+](https://nodejs.org/en/download) and
[pnpm 10.32.1](https://pnpm.io/installation), on macOS, Linux or WSL.

```sh
git clone https://github.com/OpenPoker4all/OpenPoker.git
cd OpenPoker
node openpoker.mjs doctor
node openpoker.mjs setup
node openpoker.mjs sandbox
```

`doctor` lists anything missing, and `setup` installs the dependencies. Open the URL that
`sandbox` prints. The sandbox uses temporary Play Money data and removes it when you press
Ctrl+C. The [CLI guide](docs/CLI.md) covers the other commands.

## Development

To keep your local data between runs, use the app commands directly:

```sh
cd app
pnpm install --frozen-lockfile
pnpm dev            # client on http://localhost:5199, API and WebSocket on :5198
```

Before opening a pull request, run the checks CI requires:

```sh
pnpm test
pnpm exec tsc --noEmit -p tsconfig.json
pnpm build
```

Environment variables, local demo accounts, and the desktop and phone clients are covered in
[configuration](docs/CONFIGURATION.md).

## Architecture

```text
Browser / installed PWA ──┐
Desktop shell (Electron) ─┼── HTTPS/WSS ── Traefik ── game server (:5198)
Other players ────────────┘                           │
                                                      ├─ HTTP API (JSON)
                                                      ├─ WebSocket rooms per table
                                                      └─ SQLite (node:sqlite)
```

The client is React 19 and TypeScript, built with Vite. The server is Node.js with SQLite
in WAL mode. Every balance change goes through a transactional ledger. SQLite has a single
writer, so one server suits a small service rather than thousands of concurrent players; see
the [scale plan](deploy/SCALE-PLAN.md) and [architecture](docs/ARCHITECTURE.md).

| Path | Contents |
| --- | --- |
| [`app/src`](app/src) | React client |
| [`app/server`](app/server) | HTTP API, WebSocket hub, game engines, SQLite, tests |
| [`app/electron`](app/electron) | Desktop shell |
| [`deploy`](deploy) | Docker Compose, DNS, backups and monitoring |
| [`docs`](docs) | Guides, architecture and design records |
| [`tools`](tools) | Asset generators and maintenance scripts |

## Documentation

| For | Start here |
| --- | --- |
| Players | [Player guide](docs/FOR-PLAYERS.md) |
| Organizers | [Organizer guide](docs/FOR-ORGANIZERS.md) |
| Creators | [Creator guide](docs/FOR-CREATORS.md), [marketplace guide](docs/MARKETPLACE-GUIDE.md) |
| Contributors | [Contributing](CONTRIBUTING.md), [open-source guide](docs/OPENPOKER-OPENSOURCE.md), [CI](docs/CI.md) |
| Operators | [Deployment](deploy/README.md), [configuration](docs/CONFIGURATION.md), [monitoring](deploy/MONITORING.md), [releases](docs/RELEASE.md) |
| Everyone | [All documentation](docs/README.md), [platform overview](docs/OPENPLAYERS.md), [business model](docs/BUSINESS.md), [roadmap](docs/ROADMAP.md), [changelog](CHANGELOG.md) |

## Money and balances

Play Money is free and has no cash value. Paid organizer services are optional and off by
default in a new installation. They use separate service credits, and each club's Cash Chips
stay inside that club. OpenPoker does not pay out players: any payment or buyback between an
organizer and a player is the organizer's responsibility.

## Contributing

Pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; contributions need a
DCO sign-off (`git commit -s`) and the [CLA](docs/CLA.md) checkbox. Local testing and ordinary
contributions are free. Paid marketplace listings need a separate publisher review.

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md). Report security problems
privately, as described in the [security policy](SECURITY.md).

## License

OpenPoker is licensed under [AGPL-3.0-only](LICENSE), with retained
[MIT rights](LICENSES/MIT-legacy.txt) for earlier versions and
[third-party notices](THIRD-PARTY-NOTICES.txt). You may host and modify it, including
commercially. If you run a modified version, you must offer its source to your users; see
[licensing](docs/LICENSING.md).

The OpenPoker and OpenPlayers names and logos follow the [brand policy](TRADEMARKS.md). This
project is not affiliated with GGPoker. Research into its client informed some of the interaction
design, and [naming](docs/NAMING.md) explains the old identifiers that remain.
