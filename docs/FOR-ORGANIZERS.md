# Organizer guide

An organizer runs a poker club on OpenPlayers.live: its own page, members, tables, tournaments
and chips. OpenPlayers hosts the software, and you decide who joins and what is played.

![Organizer workspace showing an active club, its web address and the Host a game button](images/organizer-workspace.webp)

## What you get

- **A club page** with your name, description and entry policy, at its own address such as
  `your-club.openplayers.live`. It is also listed in the organizer directory.
- **Member control.** Players ask to join and you approve them. Entry can be free or have a fee.
- **Private games:** Hold'em, PLO 4/5/6 and Short Deck cash tables, scheduled tournaments
  (standard, bounty, mystery bounty, satellite and flip) and three-player Spin & Go.
- **Club chips.** Your Cash Chips work only in your club. You can choose the label players see,
  such as `PTS`.
- **Club passes.** You can define up to four weekly or monthly passes with a price. A pass cannot
  include Cash Chips. It can include your Nervix World 3D salon.
- **Plugins** from the [marketplace](MARKETPLACE-GUIDE.md), shown on your club page if you wish.

## Start a club

1. **Explore first.** Open **Organizer**. Without an account you see what a club includes and the
   current prices. Looking around costs nothing.
2. **Add service credits** in **Payments**. Pay the exact amount shown, and keep the order
   reference and receipt. Credits appear after the payment has been verified, not when you
   return from checkout.
3. **Activate your membership** in **Membership**. It costs $9 a month and does not renew unless
   you turn on monthly renewal.
4. **Set up your club** in **Members**: name, description and entry policy.
5. **Host a game** in **Games**. The form shows the fee before you confirm.
6. **Welcome your players.** Approve their requests and share the event's invite link. A tournament
   with free entry needs nothing else: members and invited players register from its lobby. For
   games played with Cash Chips, send chips or tickets in **Transfers**, and check the player's
   account ID before sending.
7. **Read the result.** A finished tournament shows its final standings in **Games**.

![Games tab with buttons to create a cash table, a tournament or a Spin and Go](images/organizer-games.webp)

## What it costs

The hosting form shows whether your free week applies. For paid setup, check the fee credits applied first and the remaining debit from your service-credit balance. If the free week ends during confirmation, review the paid quote before proceeding.

For a free Play Money cash table, finish the hand and ask other players to leave before choosing **Resolve funded seats**. This returns your remaining practice stack and clears bot chips so you can delete the table.

These are the OpenPlayers.live prices, in US dollars, paid from service credits. The app shows the
current fee before you confirm. A self-hosted copy has billing switched off by default.

| Service | Price |
| --- | --- |
| Organizer membership | $9 per month, including 100,000 Cash Chips each paid month |
| Extra Cash Chips | $1 per 10,000 |
| Cash table | $10 to set up, then an hourly fee while it is active |
| Change a cash table's settings | $2 |
| Tournament | $5 to set up, plus $0.35 per entry ($0.25 from 100 entries) |
| Spin & Go lobby | $3 to set up |
| Reschedule a tournament or Spin & Go | $1 |

If you cancel a tournament before it starts, or it is cancelled because too few players joined, the
setup fee you paid comes back as credits. The reschedule fee does not.

The hourly fee falls as your club's lifetime table-hours grow. Two tables running for one hour
count as two table-hours.

| Lifetime table-hours | 1–50 | 51–100 | 101–200 | 201–500 | 501 and up |
| --- | --- | --- | --- | --- | --- |
| Per table-hour | $5 | $4 | $3 | $2 | $1 |

**Free week.** The first 500 members can start one free week each. For seven days the platform's
own fees are waived. Cash Chip grants and plugins priced by their creators are
not included.

## How cash tables work

- **Fixed terms.** Each table has a permanent Table ID. Changing its settings retires that ID and
  creates a new one, so stakes and rake never change silently.
- **Hours are prepaid.** The first hour is charged when you start the table, or when the
  first hand is dealt if you have not. Resuming within a paid hour is free. Stop the table to
  prevent further charges.
- **Running out of credits is safe for players.** The current hand finishes, then the table pauses.
- **Rake is 2–5%,** with a cap you choose. Raked chips are burned: they leave circulation and do
  not go to you or to OpenPlayers.

## Three separate balances

| Balance | Purpose |
| --- | --- |
| **Service credits** | Pay OpenPlayers for membership and hosting |
| **Cash Chips** | Played in your club only |
| **Play Money** | Free chips for practice; no value |

Cash Chips have no cash value on OpenPlayers.live and cannot be redeemed there. You send
them to your players for free. You may not sell them, lend them for money, buy them back or pay
prizes for them, on OpenPlayers.live or anywhere else. A club that breaks this rule can be closed.

## Your responsibilities

You set your club's rules and are responsible for following the laws and age limits that apply to
you and your players. Keep enough service credits for the games you have scheduled.

## Next steps

- Browse the [marketplace guide](MARKETPLACE-GUIDE.md).
- Read the [player guide](FOR-PLAYERS.md) to see what your members see.
- To run your own server instead, start with [deployment](../deploy/README.md).
