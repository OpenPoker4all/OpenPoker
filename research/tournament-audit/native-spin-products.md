# Native Play Money Spin: wallet and table-chip units

The legacy public tables charge 5,000/10,000 raw wallet units, displayed as
50/100 Play Money. Preserve their IDs, receipts, stack sizes and organizer paths.
They are not the native 5,000/10,000 Play Money products.

## Direct native evidence

On 1 December 2026 a single authorized 5,000 Play Money, uninsured, three-player
phone game completed at ×2. Entry price was 5,000 Play Money, the prize pool was
10,000 Play Money and each player started with **300 poker chips**, with 10/20
blinds rising every minute. The dealer rotated and play reached a second-place
finish with no prize. This proves the 5,000/×2 starting stack only.

- Hash-bound live-game manifest SHA-256:
  `0de0f19f06ac5c8796c5efa5ecfd6c0a48792ab0ed256fe4e29f7a398d3e878e`.
  Several live frames are hashed local PhoneExplorer captures rather than REA-bound
  artifacts. Do not describe every frame as REA evidence.
- Native 5,000 product info: REA
  `ev_4f22c1a111281cb0da41f2913cab4ee453696ceba84e1e66e476f177e3e2c041`,
  screenshot SHA-256 `6fedd55f2e70817f5d0c6eb60f6b80aa55851dbbca4fd8e14e461e725d76f540`.
- Native 10,000 product info: REA
  `ev_11febceaf472d15d130df0b104fa6ae75563d1c94d14df82b3d794871184a704`,
  screenshot SHA-256 `24f7d73b70584ab024f4903f311a0e93c27f5615c1bf63895ea29c0bb30b11d0`.
  Both info panels show a 12-second action clock and 300–1000 starting chips
  varying by multiplier. Neither provides the complete stack mapping.

## Implemented boundary

Explicit `spin_product` profiles separate raw wallet entries of 500,000 and
1,000,000 from poker chips. A one-chip waiting marker is not a starting stack
and has no cash-out value. After a validated wheel outcome, all three players
receive the observed stack before cards or blinds. An unobserved stack mapping
blocks dealing and insurance settlement.

The profile drives wallet debits, insurance premiums, ×2 refunds and prizes.
Pre-draw cancellation refunds the entry receipt, never the waiting marker.
Hard-crash refunds remain receipt-derived and idempotent. Saved hands include
the product, entry units, starting chips, multiplier and monetary prize ladder.
The client uses unit-one chips and bet input for these profiles while prices
remain wallet-formatted.

## Release limit and verification

**These profiles are not seeded, listed or offered as complete products.**
Only the 5,000/×2 stack mapping is implemented. No starting stack is invented
for other multipliers or the 10,000 product. Legacy and organizer products
remain on their existing paths. This is not a native-parity certification.

Regression coverage includes a forced ×2 automated game through its final hand,
saved-hand stack continuity (900 total chips), the final-hand winner's exact
wallet prize, insured entry/refund at both prices, cancellation, disconnect,
duplicate requests, restart idempotence, chip labels and bet-input units.
The 10,000 insurance test verifies accounting independently of gameplay; it does
not demonstrate a native 10,000 game or its starting stack.
