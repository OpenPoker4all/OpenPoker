# Feature tour

What the OpenPoker client and server do today. To try it, run the
[local sandbox](CLI.md) or open [OpenPlayers.live](https://openplayers.live).

## Lobby
- Frameless macOS window with the client's title bar, traffic lights, online counter and
  icon strip.
- Original POKER / TOURNAMENTS / SLOTS / CASINO header pills and Bad Beat Jackpot ticker.
- Game tabs built from the client's tab artwork: **Home, All-in or Fold, Rush & Cash,
  Hold'em, PLO/PLO5/PLO6, Short Deck, Spin & Gold, Mystery Battle Royale**.
- Promotional carousel (Flipout banner), live lobby chat, notifications, guest browsing.
- Cash-game table list with stake/seat/speed filters, search, favourites, sortable
  columns, animated mini-table preview, buy-in range, Join/Open, Table View / Group View.
- On phones the list scrolls with momentum and a single tap opens the buy-in sheet.

## Poker tables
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

## Tournaments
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

## Casino and slots
- Slots (5×3, 10 paylines, server-authoritative payouts), roulette (single-zero, full bet
  set), blackjack (3:2, hidden dealer card), baccarat, Dragon Tiger, Sic Bo, Crash and
  Prop Bet markets with server-side settlement.

## Cashier, rewards and profile
- USD / P$ / T$ / Gem balances, deposit/withdraw, payment methods, full transaction
  ledger and bonus offers.
- Daily freebie, GGPass, 10-step reward track, daily missions, Fish Buffet wheel,
  leaderboards, VIP benefits, Ocean Rewards gem store, GG Care, Honeymoon.
- Hand history with filters and replay, My Page hub, profile stats, avatar picker,
  nickname change, security settings, responsible-gaming limits.
- Identity verification submission and review.

## Settings
Language (30 languages), sound channels and volume, animations, run-it-twice, auto-muck,
four-colour deck, time bank, table themes, card backs/fronts and room backgrounds,
betting shortcuts, stack display, auto top-up, hotkeys, **Betting controls** (mouse-wheel
direction, big/small-blind step, Enter Always/Never confirm) and password/session
management.

## Admin console (`#/admin`)
Dashboard (users, hands, tables, tournaments, live tables, turnover, jackpot, online,
recent transactions), user management (balances, credit/debit, ban, reset password,
delete), cash-table and tournament editors, promotions/banners, missions, game settings,
branding uploads, verification review, CSV exports, transaction ledger, audit log and
lobby announcements.
