# OpenPlayers.live — Organizer & Casino Builder Guide

Build, brand, and operate your entire private poker & casino club inside your **Organizer Card** on **OpenPlayers.live** — with automated hosting, immutable Table IDs, Cash Chips with rake burn, and optional **Nervix World** 3D salon integration.

---

## 1. Activate Membership & Receive Your Organizer Card

1. Sign in to **OpenPlayers.live** and open **Organizer → Overview**. The Start Here checklist reads current account state and links to the next control.
2. Add **Service Credits** in **Organizer → Payments**, then activate the **$9/calendar-month Organizer Membership** in **Organizer → Membership**.
3. You immediately receive:
   - Your **Organizer Card** (public club profile at `#/organizers?club=<your-id>` + private **My Casino** workspace)
   - **100,000 Starter Cash Chips** in your isolated per-organizer chip ledger (credited every monthly membership period!)
   - Access to eligible Marketplace management plugins; plugins are not purchased or approved automatically

Service Credits, Organizer Cash Chips and Play Money are three separate balances. Service
Credits pay platform fees. Organizer Cash Chips are isolated virtual club units. Play Money
is the free practice wallet. The interface shows all three together; none converts into another.

---

## 2. Build Your Club Inside Your Organizer Card

Review eligible plugins in the **OpenPlayers.live Marketplace**, then manage approved access from **Organizer → Overview**:
- **Cash Table Manager** (`DansiDanutz`) — Hold'em, PLO 4/5/6, Short Deck cash tables
- **Tournaments Manager** (`DansiDanutz`) — Standard, Bounty, Mystery Bounty, Satellite & Flip & Go MTTs
- **Spin & Go Manager** (`DansiDanutz`) — 3-max Jackpot SNG tables
- **NervixPay Direct P2P Commerce** (`NervixPay`) — Connect your own NervixPay merchant for Club Subscriptions & ecosystem payments
- **Nervix World 3D Salon Bridge** (`Nervix World`) — Connect your Organizer Card to a 3D business salon in Fountain Square
- **Community Slots & Themes** — Any verified 3rd-party Creator plugin merged into OpenPoker

---

## 3. Cash Game Table Lifecycle (Immutable Table IDs & First-Card-Dealt Billing)

Before creating any game, choose **Free Play Money test** or **Paid Organizer hosting**.
The confirmation reads the current service-credit balance and server tariff. Do not rely on
the examples below if the live confirmation differs.

Every paid Cash Game table inside your Organizer Card follows strict, player-trusted rules:

1. **Create Table (`$10` setup credits):**
   - Choose game type, blinds (`SB`/`BB`), min/max buy-in, seats (`2–9`), and rake (`2%`, `3%`, `4%`, or `5%` + whole-chip cap).
   - The table receives a **unique, immutable Table ID** (`home-<orgId>-<id>`) listed inside your Organizer Card.
2. **Edit Table Settings (`$2` edit credits → NEW Table ID):**
   - Anytime you edit blinds, buy-ins, seats, or rake via `POST /api/marketplace/billing/cash/:id/edit`, the server finishes active hands cleanly, retires the old Table ID, deducts **`$2` in Organizer Credits**, and mints a **brand-new immutable Table ID** listed in your Organizer Card.
   - *Why?* Players always know the exact rake and stakes locked to their Table ID — zero silent mid-hand changes.
3. **First-Card-Dealt Hourly Billing:**
   - When players sit down and the **first card is dealt**, the server automatically deducts the **first hour fee** from your Organizer Credits and opens a 60-minute prepaid window (`startCashOnFirstDeal`).
   - Volume-tiered hourly rates drop automatically as your lifetime paid hours grow:
     - Hours `1–50`: **`$5/hr`**
     - Hours `51–100`: **`$4/hr`**
     - Hours `101–200`: **`$3/hr`**
     - Hours `201–500`: **`$2/hr`**
     - Hours `501+`: **`$1/hr`**
   - **Keep Credits Topped Up:** If your balance reaches zero at an hour boundary, the **current hand always finishes cleanly** and player chips stay safe, then the table pauses until you top up Credits.
   - **Pause and resume:** pausing prevents future hourly renewal but does not refund the current prepaid window. Resuming inside that window is free.

### Free Play Money tests

Free tests charge no membership, service credits or Organizer Cash Chips. New cash tests open
watch-only and do not auto-seat the creator or bots. If a human later takes a seat, practice
bots may fill seats. Games then shows the funded seats. Finish any active hand and ask other
humans to leave so they cash out their own stacks. **Resolve funded seats** then returns the
organizer's remaining stack and explicitly removes synthetic bot practice chips before deletion.
It rejects before changing anything if a hand is active or another human remains. That guided
cleanup is unavailable to paid/Cash Chip tables and never alters their balances or lifecycle.

---

## 4. Tournaments & Spin & Go Billing (2-Layer Split)

- **Tournaments:**
  - **Creator Fixed Fee:** `$5` per tournament created (`tournament_setup`)
  - **Platform Per-Registered-Player Meter:** `$0.35` per registered entrant (`$0.25` per entrant at `100+` players), deducted automatically from Organizer Credits when the tournament starts (`GGPOKER_TOURNAMENT_PLAYER_METERING=on`).
  - **Reschedule before start:** `$1` in Organizer Credits.
- **Spin & Go:**
  - **Creator Fixed Fee:** `$3` per Spin lobby created (`spin_setup`)
  - **Platform Meter:** `$0.50` per Spin table started (`spin_launch_cents`)

---

## 5. Cash Chips Economics (Wholesale Packs, Custom Units & Rake Burn)

Your club's **Cash Chips** economy is strictly isolated to your Organizer ID:

1. **Buy Wholesale Cash Chips Assets:**
   - Purchase extra packs anytime in **Organizer → Transfers / Cash Chips Assets** at **`$1` in Service Credits per `10,000 Cash Chips`**.
2. **Set Your Custom Club Display Unit (`POST /api/organizers/me/chip-unit`):**
   - Configure your preferred club display label — **`PTS`**, **`USD`**, **`EUR`**, **`RON`**, or any custom 1–8 character code — plus an optional club reference note.
   - OpenPlayers always displays a clear virtual-unit notice: *"Cash Chips are virtual club units with no monetary value or cashout redemption on OpenPlayers.live."*
3. **2-Way Club Transfers & Rake Burn:**
   - **Send Chips to Players:** Transfer Cash Chips (e.g., `100` chips) from your Organizer inventory into an approved club member's wallet.
   - **Table Rake Burns Circulating Supply:** Every pot dealt on your cash tables deducts your configured `2%–5%` rake and routes it permanently into the **immutable `burn` ledger**.
   - **Return Chips to Organizer:** At the end of a session, a player holding `80` remaining chips transfers those `80` chips back to your Organizer inventory.
   - **Self-Balancing Margin:** Because `20` chips were permanently burned by rake, total circulating player chips always shrink over time (`Issued > Remaining`). You keep the spread, and replenish fresh Cash Chip packs from OpenPlayers Marketplace whenever your club inventory runs low.

---

## 6. Tiered Club Subscription Passes & Nervix World 3D Salon

Inside **My Casino**, Organizers can publish up to **4 recurring Club Subscription Passes** (`POST /api/organizers/me/tiers` · public `GET /api/organizers/:id/tiers`):
- Choose **Weekly** or **Monthly** duration, USD price, and optional fixed **virtual Club Chip allowance** per renewal.
- Toggle **`includesWorldSalon`** to bundle access to your **Nervix World 3D Salon** (`bld_dangg` in Fountain Square via `/api/world/claim`), unifying your poker/casino club and 3D social lounge under one clean **NervixPay** club pass.

---

## 7. Organizer Responsibilities

- Keep your Organizer Service Credits funded so active cash tables and scheduled tournaments run smoothly without interruption.
- You are solely responsible for complying with all local laws and age requirements (`18+`/`21+`) in your jurisdiction. OpenPlayers.live provides B2B social-club hosting software only and never processes or mediates player real-money cashouts.
