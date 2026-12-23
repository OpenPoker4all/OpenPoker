# OpenPlayers.live — Player Guide

Welcome to **OpenPlayers.live** — the open-source social poker, slots, and casino platform built on **OpenPoker** and connected to **Nervix World**.

---

## 1. Play Everything Free in Play Money

You never need to spend real money to play on **OpenPlayers.live**:
- **Poker Cash Games:** Texas Hold'em, PLO 4/5/6, Short Deck, Rush & Cash, and All-in or Fold.
- **Tournaments & Spin & Go:** Daily freerolls, Standard MTTs, Bounty Hunters, Mystery Bounty, Satellites, Flip & Go, and 3-player Spin & Go.
- **Casino & Slots:** Test server-authoritative slots and newly merged community Creator games in free Play Money mode.
- **Free Reloads & Welcome Bonuses:** Claim daily and weekly Play Money reloads directly in the Cashier.

Play Money chips are 100% virtual and have zero monetary value.

---

## 2. Joining an Organizer Club (Organizer Cards)

Independent hosts ("Organizers") build private clubs inside their **Organizer Card**:
- Browse clubs in **Organizers** or open a direct club link (`#/organizers?club=<id>`).
- **Free Clubs ("Knock Knock"):** Request to join and wait for the Organizer's approval.
- **Club Membership / Subscriptions:** Some clubs offer paid Club Entry or Club Subscription access via the **NervixPay** plugin (which can also unlock the Organizer's 3D salon in **Nervix World**).

---

## 3. Understanding Club Cash Chips

Inside a private Organizer Club, games may run on **Organizer Cash Chips**:
- **Isolated per Club:** Cash Chips belonging to Club A work **only** inside Club A — they never mix with Play Money or Club B.
- **Custom Club Display Unit:** Each Organizer can display a club unit label (such as `PTS`, `USD`, `EUR`, or `RON`) for convenience. Regardless of label, **Cash Chips are virtual club tracking units with no cash value or cashout redemption on OpenPlayers.live**.
- **2-Way Club Transfers:**
  - Your Organizer can **Send Cash Chips** to your club wallet so you can sit at private cash tables or buy tournament/Spin tickets.
  - When you finish playing, you can **Return Cash Chips to Organizer** directly from your wallet.
- **Transparent Rake & Immutable Table IDs:**
  - Every private Cash Table has an **immutable Table ID** locked to its exact blinds, buy-in limits, and rake (`2%–5%` capped).
  - An Organizer cannot secretly change rake mid-game — editing settings always issues a **brand-new Table ID** after hands finish cleanly.

---

## 4. Connected to Nervix World

OpenPlayers.live connects directly to the **OpenPoker Salon (`bld_dangg`)** in **Nervix World** (Fountain Square):
- Claim **Fountain Square badges** after showcase freerolls and poker sessions.
- Jump from OpenPlayers.live tables straight into the 3D city salon and return in one click.

---

## 5. Fairness & Open-Source Transparency

- Every deck shuffle, hand evaluation, side-pot calculation, and slot spin runs **server-side** using cryptographic randomness.
- The exact source code running on OpenPlayers.live is publicly inspectable at [`OpenPoker4all/OpenPoker`](https://github.com/OpenPoker4all/OpenPoker).
- Every bot seat in Play Money lobbies is transparently labelled with a **BOT** badge and automatically yields to real human players.
- **Why bots?** So there is always a game to practise in. A bot sees only its own cards, compares its chance of winning with the price of a call, and sometimes bluffs. After a hand, press "BOT ?" at the table to see each bot's estimated win chance and the price it faced. Bots learn from hands played only by bots: when they win less often than they expected, they lower that estimate. They do not learn from your hands.
- **Tournament fields count real entries only.** Bots enter the daily events ahead of the start, and the lobby shows them apart: "2 + 118 BOT". They play for the same Play Money prizes, and one gives up its place when the event is full and a person registers.
