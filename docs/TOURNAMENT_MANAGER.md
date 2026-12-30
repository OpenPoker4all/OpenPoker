# Tournament Manager

Open **Organiser → Create tournament** to configure a private event. The existing
`tournaments-manager` marketplace capability controls paid hosting. Local Play
Money testing remains free; choose the game economy before creating an event.

## Setup and costs

- Organiser membership: $9 per calendar month, renewed manually.
- Tournament setup: $5 in service credits, once per successful creation.
- Rescheduling an unstarted future event: $1 per changed schedule. Retrying the
  same operation does not charge again. There is no hourly tournament charge.
- Configure format, mode, buy-in, entry fee, starting stack, blind-level duration,
  start time and 2–144 maximum players. Up to eight active private events may
  be hosted; completed and cancelled history does not consume that allowance. Times are displayed in the browser's
  local timezone and sent to the server as UTC.
- Cash Chip events are freezeouts: registration closes at the scheduled start.
  They require at least two registered players. Re-entry, add-ons and Cash Chip
  satellite awards are not supported. Unsupported satellite creation is refused.

## Tickets and balances

The organiser can buy tickets from their own scoped Cash Chip wallet and transfer
them to players. Players with chips in that same economy can also buy tickets.
Each ticket is bound to its tournament, buy-in, fee and starting stack. A ticket
cannot be redeemed twice or bypass the configured player limit. Tournament stacks
are playing units and never become Cash Chip wallet balances directly.

At the start, buy-ins fund the prize escrow and entry fees leave circulation.
Unused issued tickets are refunded to their current holders. Bounty and Mystery
events additionally reserve the configured bounty per entrant from the organiser;
the event cannot start without that reserve. Organisers should fund it beforehand.

## Rules: organizer events follow GGPoker

Organizer events use the same rules as the GGPoker-style catalog events: the GG
payout curve (`payout_curve: 'gg'`, `ggPayoutTable` in
`app/server/gg-tournament-rules.js`) and the GG blind structure for the chosen
speed (`structure_type`, `GG_STRUCTURES`). The ante and blind behaviour is in
[TOURNAMENT-BLINDS.md](TOURNAMENT-BLINDS.md). Satellites award whole target seats
(the pool divided by the target's buy-in plus fee) and pay any remainder to the
next place. The tournament lobby displays the server's exact prize table.

This is a product decision, made on 4 December 2026. GGPoker is the reference for
organizer tournament rules, and ClubGG only for the create form's layout. Do not
replace these rules with a house curve. The older 50 BB, 1.5× per level and
50/30/20 (62.5/37.5 heads-up) curve remains only for events created before the GG
rules, and must not be extended to organizer events. Custom blind schedules and
custom payout percentages are not offered.

## Management and recovery

The Organiser tab lists event terms, capacity, registration count and status.
Open the lobby to inspect the field and payouts; select the invite-link field to
copy it. Rescheduling preserves ticket terms. Cancel an unstarted event to refund
issued and redeemed tickets to their current holders. The setup fee you paid
comes back once as credits, also when an event is cancelled because too few
players joined. Rescheduling fees are not refunded. Started events cannot be cancelled
through this control; interrupted-event resolution remains an audited operator
operation.

Winner payouts use the existing escrow ledger. Duplicate settlement requests do
not pay twice. Game recovery keeps the existing between-hand checkpoints and
operator recovery rules; this interface does not alter them.

## Verification

`node --test server/tournament-manager.test.js` covers invalid capacity without a
charge, paid setup replay, registration capacity, ticket transfer/redemption,
ownership checks, rescheduling replay, cancellation conservation, actual heads-up
hands and final payout/fee conservation. The Chrome organiser workflow covers
creation, displayed terms, five viewport widths, player ticket registration and
cancellation refunds. Existing event, room, checkpoint and billing tests remain
part of CI.

Mystery bounty draws and Cash Chip escrow validation share the same tiers:
0.1×, 0.25×, 0.5×, 1×, 2×, 5× and 10× the configured base. Each draw rounds to
whole chips with a one-chip minimum. Ordinary Bounty payouts remain exactly the
configured base. Replaying the same eliminated player's payout cannot pay twice.


The bounty belongs to the winner(s) of the last pot the eliminated player was
eligible to win. A tied winner must cover that player's full all-in to share it;
if only one tied winner covers, that winner receives the entire bounty. A higher
side-pot win alone does not earn a shorter player's bounty. Tied covering winners
split a single draw equally, with whole-chip remainders clockwise from the dealer.
A one-chip draw can therefore give one winner one chip and the other zero.

Cash Chip shares are committed together under one immutable knockout reference.
Changed recipients or amounts are rejected, identical retries pay nothing extra,
and older single-recipient references remain authoritative. A payout failure
leaves the busted seats in place and retries the same draw before ranking them.
The server bounty hook receives a total `amount` and ordered `shares` containing
`winnerId`, `winnerNick` and `amount`; client notifications remain one per positive
share and identify Cash Chip payouts explicitly.

### Upgrading tournament entry receipts

Before rollout, use a consistent offline backup to count existing registrations. On the old schema, every existing registration predates entry receipts:

```sql
SELECT tournament_id, COUNT(*) AS registrations
FROM tourney_regs GROUP BY tournament_id;
```

If any remain, schedule the upgrade after those entries have settled or been withdrawn under the old release. Recheck at the write freeze. The upgrade preserves registrations but leaves their entry IDs empty: the old ledger recorded paid entries by name, and free entries could have no ledger row. The new withdrawal path refuses an unverified refund. Do not reconstruct the paid amount from today's tournament price or match receipts by name alone.

After upgrading an offline copy, repeat the count with `WHERE entry_id IS NULL` before `GROUP BY`. An unexpected nonzero result needs operator reconciliation before enabling withdrawals for those entries.

### Play Money Flip & Go creation

In SuperAdmin → Tournaments → Play Money Flip & Go, set the prize contribution and fee **per purchased stack**, the guaranteed prize pool, seats per flight and start time. Contributions default to 100 whole Play Money and fees to 0. The contribution must be a whole amount from 1 to 1,000,000,000; the fee and guarantee allow 0 to 1,000,000,000. Fees never fund placement prizes. Each purchased stack still gives 1,000 tournament chips, with the standard eight-flight Hold’em structure; the preset hides generic game/mode controls that do not apply.

A player choosing three stacks in each of two flights pays six contributions plus six fees. Winning stacks combine into one Go seat. Registration receipts and the event audit retain each stack purchase separately. Creating a preset with an existing event ID fails instead of replacing its booked terms. Payout scaling uses integer arithmetic, including large configured pools; unseen reference payout ladders remain a separate parity requirement.

The lobby separates unique players, purchased stacks and flight entries. Go qualifiers are combined by player, including wins in multiple flights. Before Go starts, the prize preview follows the players qualified so far; no paid-place count is invented before the first qualification. All qualified Go players are paid, while the nine-player skip uses its regular tournament payout and bubble. Completed Flip events show the final saved hand’s blinds without inventing a remaining countdown. Historical entries without stack receipts retain their original display counts.

Completed Play Money Flip & Go player lists survive live-room retirement. Finishing positions come from saved Go hands and elimination groups, including button-relative simultaneous busts and the nine-player skipped-Flip case. The prize column shows actual Play Money win, finishing-payout and deal credits for that player; payout size does not determine rank. A sole qualifier may win without a Go hand and is identified by the saved Flip qualification, independently of the wallet recipient. Incomplete legacy histories do not receive invented ranks. Browser verification uses explicitly synthetic, disposable fixtures; live bot audits separately compare the API ranks and credits with independently derived hand results.

The46-qualifier Go ladder includes all directly observed posted places from the Romanian09:05 event on30November2026 (64.91 reference pool). The original-pool regression matches every posted amount; the complete46-qualifier bot audit verifies whole-chip scaling, hand-derived finishing ranks, actual wallet recipients and completed player results. This observation does not establish PLAYGG rounding at unobserved pool sizes or the final hand of the reference event.
