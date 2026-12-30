# The Diamond plug-in

An optional, free Marketplace plug-in for organizers. The organizer buys Diamonds, sells
them to the players of their own club and, if they want, buys them back. The organizer is
the seller and the buyer and sets both prices. OpenPlayers provides the software. The
plug-in is listed under its creator, DansiDanutz, like the casino plug-ins.

**Diamonds have no use yet.** They can't enter tournaments or buy anything for now. The
product page, the organizer's stock and the player's request form all say so, from one text:
`DIAMOND_USE_NOTICE` in `app/server/diamond-plugin.js`. Change it when that changes.

**No money leaves the platform.** Stock, sales and buy-backs are paid in the club's own
Cash Chips. A buy-back pays club chips only. Nothing here is a payout or a cash conversion.

## Adding and removing it

- An organizer adds the plug-in to their own club from the Marketplace. At that moment they
  accept a short statement. Who accepted which version, and when, is kept in an insert-only
  table (`organizer_diamond_acceptances`).
- Access is the Marketplace's own record (`marketplace_entitlements`, product
  `diamond-plugin`). The server checks it on every write. A plug-in in one club opens
  nothing in another.
- Without the plug-in nothing about Diamonds is shown, and writes answer 409.
- Removing it stops new stock, sales and buy-backs. Stock, balances and history stay, and
  open requests can still be rejected or cancelled. Adding it again continues from there.
- If an administrator revokes the access, only an administrator can give it back.

> **The statement is a draft. A lawyer must approve it before Diamonds are switched on.**
> It is `DIAMOND_TERMS` in `app/server/diamond-plugin.js`. Change its version with every
> change of the text: each organizer is then asked again before they can trade.

## How Diamonds move

| Step | Who | What moves, in one transaction |
| --- | --- | --- |
| Buy stock | Organizer | 9,500 of their own Cash Chips per Diamond are burned; the Diamonds go to their stock |
| Sale | Player asks, organizer approves | Chips from player to organizer; Diamonds from stock to player |
| Buy-back | Player offers, organizer approves | Diamonds from player to stock; chips from organizer to player |

- A Diamond is worth $1 (10,000 Cash Chips at the platform price). The organizer pays 5%
  less, $0.95. The discount is one constant, `ORGANIZER_DISCOUNT_PERCENT`.
- The organizer types their own price in club chips, with "$1 suggested" beside it. The
  amount in chips is shown only for a club that uses points.
- The buy-back price is optional. Empty means the club does not buy back.
- A request or an offer keeps the price it was made at. It moves and reserves nothing until
  it is approved, and approval is refused if either side is short.
- Only players who belong to the club can buy, and they see it only on that club's page.
  Someone who left the club can still offer back Diamonds they hold, if the club buys back.
- Every order carries a key. Sending it again, or clicking twice, never moves anything twice.
- Chips tied up in session credit cannot be used.

## Records

`organizer_diamond_movements` has one row, which cannot be changed, for each stock purchase,
sale and buy-back. For each club this must hold, and the daily close checks it:

    bought + issued earlier = stock + all player balances

"Issued earlier" is what the version before stock gave out. Those balances stay valid, and
an open request from then keeps its price and is served from stock.

## Not in this version

Tournaments with Diamond entry (who runs them is still open), Diamond prizes, trading
between players or clubs, and external payments. Before any of these, define and test prize
escrow, reserves, disputes, cancellation and restart recovery.

## Release boundary

Diamonds are off by default; an operator turns them on with `GGPOKER_DIAMONDS=on`. While they are off the plug-in is missing from the catalog and cannot be
added, and only rejecting or cancelling an open request works. Use only disposable users,
memberships and chips in tests.
