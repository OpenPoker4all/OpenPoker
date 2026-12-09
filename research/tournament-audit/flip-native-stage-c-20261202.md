# Native Flip table: 2 December 2026, 06:25 RO

PLAYGG Android Stage C table 1 was observed without joining or buying in. Five
native saved-hand screens establish this complete table, including an explicit
later-hand bonus. The fixture contains independently transcribed facts and image
SHA-256 digests; native images and videos stay outside the source repository.
Anonymous IDs follow the occupied seats clockwise, beginning with the first dealer.
They do not identify native accounts or claim absolute client seat numbers.

| Native hand | Contested chips | Uncalled return | Surviving stacks by anonymous ID |
| --- | ---: | ---: | --- |
| TM6734981240 | 46,000 | 0 | 3: 3,500; 5: 34,500; 7: 8,000 |
| TM6734981243 | 21,500 | 26,500 to 5 | 3: 8,250; 5: 37,250; 7: 2,500 |
| TM6734981246 | 19,000 | 29,000 to 5 | 5: 44,250; 7: 3,750 |
| TM6734981250 | 7,500 | 40,500 to 5 | 5: 40,500; 7: 7,500 |
| TM6734981253 | 15,000 | 33,000 to 5 | 5: 48,000 |

Starting purchases total 26,000 chips. Two first-hand bonuses add 20,000;
hand TM6734981243 explicitly credits player 3 another 2,000 for 4c/6c/5d.
That player's first-hand stack is 1,000, so this later bonus has an observed
purchase baseline. All 48,000 chips reach player 5. Displayed forced pots are
475, 375, 375, 350 and 350; dealer succession is 1, 3, 5, 7, 5.

The regression compares every recorded award and return against the engine,
checks bonuses against the original purchases and preserves chips across all
five hands. Corruption checks redirect awards/returns and change bonus credits.
A disposable SQLite session reloads between each hand, keeps its carried stacks
and original purchase bases, and produces exactly one 48,000-chip qualifier.
Recorded cards and choices are supplied to this replay; this is separate from
random bot-play acceptance and does not prove a shuffle algorithm.

Limits: this establishes one complete Flip table. It does not reconcile all A–H
flights, subsequent Go payouts, a paid native wallet receipt, initial dealer
selection, or exact participant animation timing. Those remain open in the full
Flip & Go acceptance checklist. No production engine change was required by
these five observed settlements.

## Observed fourteen-player Go preview

At 06:40 RO, the linked 07:05 Go event had 14 qualifiers from flights A–C.
All fourteen stacks matched the completed flight rosters and totaled 559,000.
The displayed 5,000-minor-unit pool advertised awards
973/785/638/519/422/343/278/226/184/149/132/117/117/117.
The old fallback instead advertised 673 for first and 47 for fourteenth.
A failing regression captured this difference; the calculator now reproduces
all fourteen observed awards at this exact pool. This is a changing pre-start
preview, not a locked final ladder or evidence for scaling other pool sizes.
Source: PhoneExplorer-2026-12-02-06-40-04-536.png, SHA-256 cbead524eec4ad6ea1f7e5636ea8242f5328c0e53b050ceae6d73d755f09acf6.

The disposable real-server acceptance run uses 105 paid Play Money entrants
across flights of 40/40/25, with 10 PLAY buy-ins, 1 PLAY fees and a 5,000 PLAY
guarantee. It completed 37 Flip rounds and six Go hands, reconciled the entry
ledger and wallets, and paid every one of the fourteen posted awards. CI runs
this case with `--field14-5000` and retains its JSON evidence. This verifies our
configured equivalent; it does not reconstruct the native entrants' purchases.
