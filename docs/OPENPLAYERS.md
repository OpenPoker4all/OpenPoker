# OpenPlayers.live — Official Platform Architecture & Overview

**OpenPlayers.live** (the rebranded evolution of **DanGG.live**) is the official hosted platform, Play Money playground, Organizer SaaS, and Creator Marketplace powered by the open-source **[OpenPoker](OPENPOKER-OPENSOURCE.md)** engine.

---

## Core Philosophy

1. **100% Free Play Money for Everyone**
   - Anyone can visit **OpenPlayers.live** (or clone **OpenPoker**) and test every poker format, slot machine, casino game, table theme, and newly merged Creator plugin in **Play Money mode** with zero real money required.
2. **Open-Source Community, Commercial Creator Economy**
   - Anyone can contribute features, table themes, slot machines, poker variants, or organizer tools to `OpenPoker4all/OpenPoker`.
   - Once reviewed and merged into `main`, approved plugins enter the **OpenPlayers.live Marketplace**.
   - When an Organizer licenses a plugin, the Organizer pays the Creator **directly via NervixPay** (wallet-to-wallet, zero fund custody by OpenPlayers), while OpenPlayers deducts its platform royalty from the Creator's prepaid Credit balance.
3. **Organizer Cards ("Build Your Entire Club")**
   - Organizers hold a monthly membership, receive their public & private **Organizer Card**, install Marketplace plugins, mint immutable **Table IDs**, purchase wholesale **Cash Chips Assets**, and optionally connect their **Nervix World** 3D salon.

---

## The Ecosystem Stack

```text
OpenPoker (Public AGPL-3.0 Core)
   │  Play Money Poker · Slots · Casino · Plugin Runtime
   ▼
OpenPlayers.live (Hosted Platform & Marketplace)
   ├─ Founding Creators: DansiDanutz · NervixPay · Nervix World
   ├─ Game Plugins: Cash Tables · Tournaments · Spin & Go · Creator Slots
   ├─ Commerce Plugin: NervixPay Direct P2P Checkout (Non-Custodial)
   ├─ World Plugin: Nervix World 3D Salon & Fountain Square Bridge
   └─ Asset Packs: Wholesale Cash Chips · Themes · 3D Card Squeeze
```

---

## The 4 Strictly Isolated Ledgers

OpenPlayers.live enforces **database-level immutability** (`no_update` / `no_delete` triggers) across four completely separate ledgers that **never** convert into one another:

| Ledger | Scope | Purpose | Cashout on OpenPlayers.live? |
| :--- | :--- | :--- | :--- |
| **1. Play Money** | Global free sandbox | Testing poker, tournaments, slots, and every new plugin free | Never |
| **2. Club Cash Chips** | Isolated per Organizer | Wholesale virtual club chips (`$1` / 10,000 chips), 2-way club transfers (`Send` / `Return`), burned permanently by table rake (`2%–5%`) | Never (virtual club ledger only) |
| **3. Organizer Service Credits** | Prepaid USD cents | Monthly membership, table setup, table edits (`$2` → new immutable Table ID), First-Card-Dealt hourly runtime, tournament per-player meter, wholesale Cash Chip packs | Audited unused-credit refund policy only |
| **4. Creator Royalty Credits** | Prepaid USD cents | Reserves & settles the 20% platform royalty on direct NervixPay plugin sales; auto-pauses new sales when balance is too low and auto-resumes on top-up | Audited unused-credit refund policy only |

---

## The 2-Layer Revenue Machine

Every commercial activity separates **Creator Plugin Earnings** from **Platform Infrastructure Metering**:

- **Layer 1 — Creator Earnings:** Fixed setup/license fees paid directly to the plugin's Creator via NervixPay (`DansiDanutz` for core engines; any approved community Creator for third-party plugins), with a **20% platform royalty** deducted from the Creator's prepaid Royalty Credits.
- **Layer 2 — Platform Runtime Meter (100% OpenPlayers.live):** Mandatory infrastructure credits paid by the Organizer on active usage — regardless of who built the plugin:
  - **Cash Tables:** First-Card-Dealt hourly runtime (`$5/hr → $1/hr` volume tiers) + `$2` per Table Edit (mints a new immutable Table ID)
  - **Tournaments:** `$0.35` per registered player (`$0.25` at 100+ players)
  - **Spin & Go:** `$0.50` per Spin table launched
  - **Slots / Casino Plugins:** `$0.75` per 1,000 spins
  - **Wholesale Cash Chips:** `$1` per 10,000 chips (replenished as rake burns supply)
  - **Memberships:** `$9/month` Organizer & `$9/month` Creator

---

## Legal & Compliance Boundaries

- **Non-Custodial Commerce:** NervixPay settles payments directly wallet-to-wallet; OpenPlayers.live never custodies player deposits or real-money bankrolls.
- **B2B Social-Club Software Model:** OpenPlayers.live sells software subscriptions, hosting runtime credits, and virtual wholesale club chips. Club Cash Chips have **no monetary value or cashout redemption on OpenPlayers.live**.
- **Clean-Room Open Source:** `OpenPoker` ships original code and original artwork under `AGPL-3.0-only` with mandatory Developer Certificate of Origin (DCO) sign-off.
- **Independent Publishers, Not Equity:** Approved Marketplace Creators are independent revenue-sharing software publishers — approval grants marketplace revenue participation, not corporate shares or voting equity.

---

## Documentation Hub

- **[For Players](FOR-PLAYERS.md)** — Free Play Money, Organizer Clubs, Cash Chips, and Nervix World
- **[For Creators](FOR-CREATORS.md)** — Build plugins in OpenPoker, get merged, earn directly via NervixPay
- **[For Organizers](FOR-ORGANIZERS.md)** — Organizer Card, Table IDs, First-Card-Dealt billing, Cash Chips & Rake Burn
- **[Marketplace Guide](MARKETPLACE-GUIDE.md)** — Founding Creators (`DansiDanutz`, `NervixPay`, `Nervix World`), Launch Plugins & Pricing Matrix
- **[OpenPoker Open Source](OPENPOKER-OPENSOURCE.md)** — Clone, run local sandbox, plugin tiers & PR workflow
