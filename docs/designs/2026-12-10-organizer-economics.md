# OpenPlayers Organizer Economics: Subscriptions, Cash Chips, Burned Rake, Auto-Rebuys & Per-Entry Metering

_Approved: 2026-12-10_

## Overview

OpenPlayers separates **platform revenue (Service Credits)** from **organizer club economies (Cash Chips)** using a **burn-driven Cash Chip sink**:

1. **Subscriptions (Service Credits → OpenPlayers):**
   - Organizers pay **$9.00/month** in Service Credits for an active Organizer membership.
   - Membership unlocks private table & tournament hosting plus an initial grant of **100,000 scoped Cash Chips**.
   - As rake and tournament fees burn Cash Chips out of circulation, organizers replenish supply by buying **Cash Chip packs** (`10,000 Cash Chips` per `$1.00` in Service Credits).

2. **Cash Chips & Club Pricing (Per-Organizer Isolated Economy):**
   - Each organizer owns an isolated Cash Chip ledger (`organizer_chip_accounts` keyed by `organizer_id`).
   - Organizers set their club's Cash Chip value/terms. Players obtain Cash Chips either by paying the organizer (off-platform or via NervixPay in the Marketplace) or via organizer credit.
   - Players hold scoped Cash Chips in `wallet:<userId>`; active cash tables (`table:<tableId>`) and tournaments (`event:<tournamentId>`) isolate in-play funds in escrow.

3. **Why Rake & Tournament Fees Are Burned (`'burn'`):**
   - **Cash tables:** Pot rake transfers from `table:<tableId>` → **`'burn'`** (`kind: 'rake'`).
   - **Tournaments:** Organizers set ticket price as **`buyin` (prize pool) + `fee` (rake)**.
     - Example: Ticket = **11 Cash Chips** (`10` prize pool + `1` fee).
     - `buyin` (`10`) stays in `event:<tournamentId>` to pay winners; `fee` (`1`) transfers to **`'burn'`** (`kind: 'event_fee'`).
   - **Real-world economics:** Players pay the organizer **`X`** (e.g., `11` per ticket) and win back **`X - rake`** (e.g., `10` per ticket) in Cash Chips. When players settle/buyback with the organizer, the organizer only pays out `X - rake` and **keeps the real-money difference (`rake`) as profit**. Meanwhile, because those `rake` Cash Chips were **burned**, circulating supply shrinks and the organizer buys fresh Cash Chip packs from OpenPlayers.

4. **Automatic Rebuy / Add-On Tickets from Cash Chip Cashier:**
   - Cash Chip tournaments support **Re-entry** and **Rebuy + Add-on** formats.
   - When a player requests a rebuy or add-on in a running Cash Chip tournament, the server automatically purchases a reload ticket (`buyin + fee`) from the player's Cash Chip wallet (`wallet:<userId>`):
     - `buyin` transfers into `event:<tournamentId>` (growing the prize pool immediately).
     - `fee` transfers to **`'burn'`** (burning the reload rake).

5. **OpenPlayers Per-Entry Service-Credit Metering (Default ON under Enforced Billing):**
   - Whenever `GGPOKER_USAGE_BILLING=enforce` is active (unless explicitly disabled with `GGPOKER_TOURNAMENT_PLAYER_METERING=off`), OpenPlayers meters **every entry/bullet** in paid private organizer tournaments:
     - **$0.35 (35¢)** per entry for entries 1–99.
     - **$0.25 (25¢)** per entry once the event reaches 100+ total entries.
   - Initial entrants are charged atomically at tournament start (`chargeTournamentEntrants`), and each subsequent rebuy / re-entry bullet is charged atomically when purchased (`chargeTournamentEntry`).
   - Any organizer `fee_credit_cents` are consumed before Service Credit balance.
