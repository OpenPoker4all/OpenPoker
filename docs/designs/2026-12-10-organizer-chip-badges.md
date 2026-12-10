# Organizer Club Chip Badges & Multi-Club Wallet UX

**Date:** 2026-12-10  
**Status:** Approved by operator  
**Scope:** Automatic unique SVG Club Chip Badges (zero fiat symbols) + multi-organizer player balance display and switcher.

## 1. Problem
Players can belong to 2–3+ organizers at the same time. Each organizer's Cash Chips are a separate ledger and cannot be mixed or spent across clubs. Showing a single summed Cash Chips number in the account rail or plain `Organizer #4` text makes multi-club balances confusing, while fiat symbols (`$`, `€`, `USD`, `EUR`, `RON`) must never be used on Cash Chips.

## 2. Design Decision: Automatic Programmatic SVG Badges
- Every organizer automatically receives a **unique, persistent Club Chip Badge** stored in SQLite (`organizer_chip_badges`).
- No manual batch generation (e.g., regenerating every 100 organizers) is required:
  - **12 casino chip color palettes** × **12 central emblems** × **6 chip rim patterns** = **864 unique visual combinations** before adding the club's **1–2 character monogram**.
  - `combo_key` (`palette:rim:emblem`) is `UNIQUE` in SQLite, guaranteeing no two of the first 864 organizers collide. Beyond 864, assignment deterministically extends `combo_key` with `:#<organizerId>` so scaling never blocks.
- **Zero fiat currency symbols** (`$`, `€`, `£`, `¥`, `USD`, `EUR`, `RON`) appear in chip badges or club chip balances.
- Vector SVG renders crisply at `16px` (desktop rail), `20px` (Cashier / QuickMenu / mobile), `24px` (Club Cashier), and `32px+` (Club profile).

## 3. Multi-Club Player UX
- **Desktop `AccountRail` (112px):**
  - 0 clubs: `Cash Chips` / `0` (or `—` while loading).
  - 1 club: `[ClubChipBadge 16px]` + club's balance.
  - 2+ clubs: interactive club chip switcher row showing `[ClubChipBadge 16px]` + active club's balance + `1/N` indicator; clicking cycles clubs and remembers the active club in `sessionStorage`. Never sums separate clubs' chips into one number.
- **`Cashier`, `ClubCashier`, `OrganizerChips`, `QuickMenu`, `WalletPane`, `MobileAccountHub`:**
  - Render per-club `<ClubChipBadge />` + club name + Cash Chips balance.
  - Eliminate raw `Organizer #<id>` labels in `OrganizerChips`.

## 4. Future Extension (Phase 2)
Organizers can optionally customize their palette/emblem/monogram (with uniqueness validation) or upload a custom club logo framed inside the circular chip badge mask.
