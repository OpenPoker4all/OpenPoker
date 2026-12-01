# OpenPoker — Open-Source Developer & Contributor Guide

**OpenPoker** (`OpenPoker4all/OpenPoker`) is the public, open-source poker, casino, slots, and club-management software licensed under **`AGPL-3.0-only`**.

Anyone in the world can clone OpenPoker, run the full stack locally in **Play Money mode**, test every poker game and slot engine, build new assets or plugins, and submit pull requests to `main`.

---

## Quick Start: Run the Full Stack Locally in 3 Commands

Requirements: **Node.js 26+** and **pnpm 10.32+**.

```sh
git clone https://github.com/OpenPoker4all/OpenPoker.git
cd OpenPoker
node openpoker.mjs doctor
node openpoker.mjs setup
node openpoker.mjs sandbox
```

What `sandbox` gives you automatically:
- Full Node.js game server + React/Vite hot-reloading browser client on loopback (`127.0.0.1`)
- Fresh disposable SQLite database in an OS temp directory (auto-cleaned on `Ctrl+C`)
- **100% Play Money mode** — paid memberships, billing enforcement, Cash Chips, and payment credentials are **OFF** by default so you can build and test freely with zero risk.

---

## Two-Repo Relationship (`OpenPoker` ↔ `OpenPlayers.live`)

| Repository | Role | Who Contributes |
| :--- | :--- | :--- |
| **`OpenPoker4all/OpenPoker`** | Public upstream (`AGPL-3.0-only`). Source of truth for shared poker, casino, slots, UI, and plugin APIs. | Open to every developer worldwide via Pull Requests |
| **`OpenPlayers.live`** (formerly `DanGG`) | Official hosted platform, Marketplace, Organizer Cards, and verified production deployment built from approved public commits. | Deploys reviewed `OpenPoker` releases |

---

## Plugin Architecture (3 Tiers)

To let hundreds of creators ship games, slots, themes, and tools safely without destabilizing core ledgers:

### Tier 1 — Asset & Theme Packs
- Table felts, card decks, avatars, animations, sound packs, and lobby themes.
- Ship original assets with DCO provenance, mobile/desktop responsive verification, and WCAG AA contrast.

### Tier 2 — Data-Driven Slot & Casino Games
- Built on OpenPoker's audited server-authoritative engine (`app/server/slots.js` and casino primitives).
- Creators provide reel strips, paytables, original artwork, audio, and UI skins while the server guarantees cryptographic RNG fairness, bounded RTP, and strict chip conservation.
- Must pass automated balance/conservation and Play Money smoke tests in CI.

### Tier 3 — Full Game & Management Plugins
- New poker variants, tournament structures, analytics tools (like `Rake Lab`), commerce connectors (like `NervixPay`), or world bridges (like `Nervix World`).
- Register your plugin in [`app/server/contributor-plugins.js`](../app/server/contributor-plugins.js) with a working free Play Money `playPath`, wire server validation + cleanup + restart recovery, and never touch billing/commission ledgers directly.

---

## From PR to Live Marketplace Plugin

1. **Build & Test Locally** in `node openpoker.mjs sandbox` (Play Money mode).
2. **Verify Clean-Room Provenance** — every commit must carry a DCO sign-off (`git commit -s`), original code/artwork, and zero proprietary third-party assets or trademarks.
3. **Run Full Local Checks:**
   ```sh
   cd app
   pnpm exec tsc --noEmit -p tsconfig.json
   pnpm build
   node --test server/*.test.js
   ```
4. **Open a Pull Request** targeting `OpenPoker4all/OpenPoker:main`. Automated CI runs server tests, TypeScript checks, build notices, and Chrome smoke tests.
5. **Maintainer Review & Merge** — accepted PRs merge into `OpenPoker:main`, ship to **OpenPlayers.live** (immediately playable in free Play Money preview!), and become eligible for paid Marketplace listing under your Creator profile.

---

## License & Source Offer Rules

- Licensed under **`AGPL-3.0-only`** (preserving legacy MIT notices for the historical MIT baseline).
- Commercial hosting and forks are permitted under AGPLv3 **provided you prominently offer the exact Corresponding Source** for your modified version to all remote network users (Section 13).
- See [LICENSING.md](LICENSING.md), [CONTRIBUTING.md](../CONTRIBUTING.md), [DCO](../DCO), and [TRADEMARKS.md](../TRADEMARKS.md).
