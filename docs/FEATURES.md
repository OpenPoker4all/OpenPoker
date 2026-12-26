# Feature tour

What OpenPoker does today, area by area. To try it, open
[OpenPlayers.live](https://openplayers.live) or run the [local sandbox](CLI.md).

**On this page:** [Lobby](#lobby) · [Poker tables](#poker-tables) · [Tournaments](#tournaments) ·
[Casino and slots](#casino-and-slots) · [Clubs](#clubs) · [Account and rewards](#account-and-rewards) ·
[Settings](#settings) · [Administration](#administration) · [Phone and desktop](#phone-and-desktop)

## Lobby

![Poker lobby: game tabs at the top, five Hold'em stakes in the middle, and a preview of the selected table on the right](images/lobby.webp)

- **Tabs for each game:** All-in or Fold, Fast Fold, Hold'em, PLO, Short Deck, Jackpot SNG and
  Battle Royale.
- **Stakes at a glance:** blinds, buy-in, and how many people and bots are seated.
- **Table preview:** see who is playing before you join, or watch without taking a seat.
- **Find a table:** filter and search the list, or press **Seat me** to go straight to a chair.

## Poker tables

![Hold'em table with six players on the flop, the pot, the player's cards and the betting buttons](images/table.webp)

**Games.** No-Limit Hold'em, Pot-Limit Omaha with four, five or six cards, Short Deck, Fast Fold,
All-in or Fold, Jackpot SNG and Battle Royale.

**Betting.** Ready-made bet sizes, a slider, a number field and − / + steps. You can require a
confirmation before each bet, or choose your next action early.

**During a hand**
- The name of your best hand, updated with each card
- Main and side pots, split pots, and the option to run the board more than once
- A turn clock with a time bank
- An optional card squeeze that reveals your cards by hand

**After a hand**
- Show one card, both, or none
- See the cards that would have come next (rabbit hunt)
- Open the hand history and replay it

**At the table.** Chat and reactions, player notes, sitting out, automatic rebuy, straddle and ten
table colours. You can keep several tables open.

**Watching.** Spectators see the board, stacks and results, never the players' hidden cards, and
cannot act.

**Bots.** Bots fill empty seats at public tables, always with a **BOT** badge. The
[player guide](FOR-PLAYERS.md#bots) explains how they play.

**Rake.** Cash pots carry a capped rake, shown at the top of the table. The raked chips are removed
from play.

## Tournaments

![Tournament list with start times, buy-ins, entries and guaranteed prizes, beside the filters](images/tournaments.webp)

- **Formats:** standard, progressive and mystery bounties, rebuy and add-on, satellites,
  shootouts, flipouts, Flip & Go, and events played over several days.
- **Before you enter:** the blind structure, prizes, entries and late-registration time are on the
  event page. People and bots are counted separately.
- **While you play:** tables are balanced as players leave, and your seat, stack and view move
  with you. A running hand is never interrupted.
- **Private events:** hosts can invite players with a link.

Details: [tournament manager](TOURNAMENT_MANAGER.md), [blind structures](TOURNAMENT-BLINDS.md),
[table rules](tournament-table-rules.md), [Flip & Go and deals](TOURNAMENT-FLIP-AND-DEALS.md).

## Casino and slots

![Casino lobby with the latest wins and the table games](images/casino.webp)

- **Table games:** single-zero roulette, blackjack, baccarat, Dragon Tiger and Sic Bo
- **Crash:** cash out before the multiplier stops
- **Slots:** six games with five reels and ten paylines
- **Prop Bet:** back yourself against another player in a tournament, or take quick predictions at
  fixed odds

The server decides every result.

## Clubs

![Three clubs in the organizer directory, each with its host, rating and member count](images/organizers.webp)

- **Directory:** find a club by name, organizer or country.
- **Club page:** each club has its own address, members, games and chips.
- **Organizer workspace:** members, games, transfers, payments and membership in one place.
- **Plugins:** clubs can add games and tools from the [marketplace](MARKETPLACE-GUIDE.md).

The [organizer guide](FOR-ORGANIZERS.md) covers setup and prices.

## Account and rewards

- **My Page:** profile, statistics, friends, player notes, messages, tickets and hand history
- **Rewards:** OpenPlayers Pass, daily and weekly missions, leaderboards and OpenPlayers Rewards
- **Cashier:** balances and a full transaction history
- **Safety:** play limits and breaks, password and session management

## Settings

- **Language:** 30 to choose from. Some newer screens are still in English
- **Table look:** table, room and card designs, and a four-colour deck
- **Play:** bet-size shortcuts, hotkeys, bet confirmation, automatic top-up and buy-in defaults
- **Sound and motion:** separate volume channels, and animations you can turn off

## Administration

The admin console is for whoever runs the server. It covers users and balances, tables and
tournaments, promotions, game settings, marketplace reviews and support requests. It also has
exports, an audit log and a live view of the server. See [configuration](CONFIGURATION.md) and
[monitoring](../deploy/MONITORING.md).

## Phone and desktop

![Three phones showing the poker lobby, a table and the tournament list](images/phones.webp)

- **Phone:** use the browser or install the app. Tables fit portrait and landscape screens.
- **Desktop:** any modern browser, or the macOS app.
- **Updates:** the app checks its version when it opens and updates itself when needed.
