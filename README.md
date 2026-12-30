<h1 align="center">OpenPoker</h1>

<p align="center"><b>The open-source platform for poker, casino games and private clubs.</b><br>
Play free, run your own club, or build a game for one.</p>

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
  <a href="https://openplayers.live"><img src="docs/images/hero.webp" alt="A full six-player Hold'em table on a computer, with a second table on a phone in front of it"></a>
</p>

OpenPoker is everything needed to run an online poker room: the game server, the web and phone
app, and the macOS desktop app. **[OpenPlayers.live](https://openplayers.live)** is the official
service built on it. Every game can be played with free Play Money.

| I want to | What you get | Start here |
| --- | --- | --- |
| **Play** | Poker, tournaments and casino games, free, in the browser or on a phone | [Play now](https://openplayers.live) · [Player guide](docs/FOR-PLAYERS.md) |
| **Run a club** | A club page, members, private games and club chips | [Organizer guide](docs/FOR-ORGANIZERS.md) |
| **Build** | A free local copy to change, and a marketplace for your plugins | [Quick start](#quick-start) · [Creator guide](docs/FOR-CREATORS.md) |

## The idea in 60 seconds

<p align="center">
  <a href="https://youtu.be/X2RLSVUiIIM"><img src="docs/images/film.jpg" alt="Watch the 60-second film: Who owns the table?"></a>
</p>

Open your own poker club, under your own name. After watching,
[tell us what's missing](https://github.com/OpenPoker4all/OpenPoker/issues).
<sub>The film's images are AI-generated and its narration is an AI version of the founder's voice. 18+.</sub>

## Take a tour

### Choose a game

The lobby lists every stake with its buy-in and how many people and bots are playing. **Seat me**
finds you a chair, and **Watch** lets you look first. Bots fill empty seats so there is always a
game, and they are always labelled.

![Poker lobby: game tabs at the top, five Hold'em stakes in the middle, and a preview of the selected table on the right](docs/images/lobby.webp)

### Play a hand

Hold'em, Pot-Limit Omaha with four, five or six cards, Short Deck, Fast Fold and All-in or Fold.
The table names your hand as the cards arrive and offers ready-made bet sizes. The server deals
every card and settles every pot, so the app never decides a result.

![Pot-Limit Omaha table on the flop: four hole cards, the pot in the middle and the Fold, Check and Bet buttons](docs/images/omaha-table.webp)

### Enter a tournament

Events run through the day, with the start time, buy-in, entries and guaranteed prize on one line.
Formats include bounties, mystery bounties, rebuys, satellites, shootouts and Flip & Go. Entries
from bots are counted separately.

![Tournament list with start times, buy-ins, entries and guaranteed prizes, beside the filters](docs/images/tournaments.webp)

### Visit the casino

Roulette, blackjack, baccarat, Dragon Tiger, Sic Bo, Crash and six slot games, all with the same
Play Money balance.

![Casino lobby with the latest wins and the table games](docs/images/casino.webp)

| Roulette | Slots |
| --- | --- |
| ![Roulette with the wheel on the left and the betting board on the right](docs/images/roulette.webp) | ![Olympus Gold slot after a spin](docs/images/slots.webp) |

### Take it with you

The same account works in a phone browser or as an installed app, with controls placed for one
hand.

![Three phones showing the poker lobby, a table and the tournament list](docs/images/phones.webp)

<sub>Every screenshot shows the real app with demo players and Play Money.</sub>

## Clubs, creators and the marketplace

OpenPlayers.live connects three groups of people. Playing free needs none of this.

```mermaid
flowchart LR
  C["<b>Creators</b><br>build games and tools"] -->|submit a plugin| M["<b>Marketplace</b><br>reviews and lists it"]
  M -->|add it to a club| O["<b>Organizers</b><br>run the clubs"]
  O -->|host private games| P["<b>Players</b><br>join and play"]
```

### Organizers run clubs

An organizer gets a club page with its own web address, approves members, and hosts private cash
tables, tournaments and Spin & Go games. Each club has its own Cash Chips, which work only there.

![A club's public page with its members, rating and buttons to play or open the club cashier](docs/images/club-page.webp)

Everything is run from one workspace. Membership is $9 a month, and the app shows each hosting
fee before you confirm it. **[Read the organizer guide](docs/FOR-ORGANIZERS.md)**

![Organizer workspace with tabs for members, games, transfers, payments and membership](docs/images/organizer-workspace.webp)

### Creators build plugins

A creator builds a game, theme or tool, tests it free with Play Money, and opens a pull request.
Contributing is free. An official listing needs a $9 a month Creator membership and a review.
Organizers pay the creator directly, and OpenPlayers takes a 20% commission.
**[Read the creator guide](docs/FOR-CREATORS.md)**

![Creator Studio with the Submit a plugin button and the steps to a release](docs/images/creator-workspace.webp)

### The marketplace connects them

Each listing says what it does, who made it and what it costs. Browsing is free, and sending a
request charges nothing. **[Read the marketplace guide](docs/MARKETPLACE-GUIDE.md)**

![Marketplace catalog with categories, search and cards for three services](docs/images/marketplace.webp)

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

```mermaid
flowchart LR
  A["Browser or<br>installed app"] --> T["Traefik<br>(HTTPS and WebSocket)"]
  B["macOS app<br>(Electron)"] --> T
  T --> S["Game server<br>(Node.js)"]
  S --- D[("SQLite")]
```

The server deals the cards, runs the games and moves the balances. Clients send actions and draw
what the server reports, over a JSON API and one WebSocket room per table.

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
| Everyone | [All documentation](docs/README.md), [feature tour](docs/FEATURES.md), [platform overview](docs/OPENPLAYERS.md), [business model](docs/BUSINESS.md), [changelog](CHANGELOG.md) |

## Money and balances

Play Money is free and has no cash value. Paid organizer services are optional and off by
default in a new installation. They use separate service credits, and each club's Cash Chips
stay inside that club. Players get them for free: by default they cannot be bought, borrowed for
money or cashed out. Joining a club is
free too. See `GGPOKER_PLAYER_CHIP_SALES` and `GGPOKER_PAID_CLUB_ENTRY` in [deploy/.env.example](deploy/.env.example).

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
