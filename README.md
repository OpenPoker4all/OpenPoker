<p align="center">
  <a href="https://openplayers.live"><img src="app/public/assets/brand/og-card.jpg" alt="OpenPlayers: community poker with a real table feel" width="720"></a>
</p>

# OpenPoker

[![CI](https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml/badge.svg)](https://github.com/OpenPoker4all/OpenPoker/actions/workflows/ci.yml)
[![License: AGPL-3.0-only](https://img.shields.io/badge/license-AGPL--3.0--only-blue.svg)](LICENSE)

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
| Everyone | [Platform overview](docs/OPENPLAYERS.md), [business model](docs/BUSINESS.md), [roadmap](docs/ROADMAP.md), [changelog](CHANGELOG.md) |

## Money and balances

Play Money is free and has no cash value. Paid organizer services are optional and off by
default in a new installation. They use separate service credits, and each club's Cash Chips
stay inside that club. OpenPoker does not pay out players: any payment or buyback between an
organizer and a player is the organizer's responsibility.

## Contributing

Pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; contributions need a
DCO sign-off (`git commit -s`) and the [CLA](docs/CLA.md) checkbox. Local testing and ordinary
contributions are free. Paid marketplace listings need a separate publisher review.

## License

OpenPoker is licensed under [AGPL-3.0-only](LICENSE), with retained
[MIT rights](LICENSES/MIT-legacy.txt) for earlier versions and
[third-party notices](THIRD-PARTY-NOTICES.txt). You may host and modify it, including
commercially. If you run a modified version, you must offer its source to your users; see
[licensing](docs/LICENSING.md).

The OpenPoker and OpenPlayers names and logos follow the [brand policy](TRADEMARKS.md). This
project is not affiliated with GGPoker. Research into its client informed some of the interaction
design, and [naming](docs/NAMING.md) explains the old identifiers that remain.
