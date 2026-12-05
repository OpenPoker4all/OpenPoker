# One public Play Money balance

Public practice tables, tournaments and the free Cashier share `users.balance`, stored in hundredths of one Play Money chip. A fresh guest with 6,000 Play Money can enter an open Flip flight or a late-registering satellite without an administrator grant. Free reloads credit this same balance.

Tournament prices and historical `PLAY` receipts remain in whole-chip units. The wallet converts each such amount into hundredths once. Legacy `USD` ledger entries already use hundredths; that internal unit code does not represent real money. `publicUser.play_chips` is a compatibility view of `balance / 100`, not another spendable wallet. Table playing stacks and qualifier chips are separate from account funds. Organizer Cash Chips, Diamonds and tickets keep their own ledgers.

## Upgrade and rollback

At startup, `migratePlayWallet` atomically moves existing legacy `users.play_chips` into the shared balance at 100 hundredths per chip. It preserves old transactions and appends paired `play_wallet_consolidation` receipts: the old whole-chip balance leaves `PLAY`, and its exact scaled value enters the shared balance. A committed migration marker prevents a second conversion. Invalid amounts, overflow or receipt-write failure roll back all account, receipt and marker changes.

Take a consistent database backup and perform the existing idle-window deployment checks before upgrading. Verify each account's new balance equals its old balance plus 100 times its old legacy chips, every old transaction and hand is unchanged, and each converted account has exactly the two expected new receipts. Rollback requires the matching database backup as well as the old runtime; old code cannot understand the consolidated wallet.

## Regression evidence

`guest-flip-entry.test.js` checks ordinary guest funds, five-stack purchases, refunds, entry into a later running flight, duplicate protection, unpaid-entry rejection, Cashier reloads and preservation of fractional Play Money. `tournament-late-guests.test.js` checks paid late satellite seating using the ordinary welcome balance. `play-wallet.test.js` checks conversion, idempotency, exact old-history preservation, overflow and atomic rollback. The Flip browser smoke checks normal guest late entry at mobile and desktop widths.
