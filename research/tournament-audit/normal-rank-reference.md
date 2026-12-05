# Standard hand-rank reference

Offline observation of the installed GGPCOM client, 30 November 2026. The Mac
application was not launched and no second account session was created.

Reference file: `Game/assets/xml/hand_rank_normaldeck.txt` beneath the existing
GGPCOM application-support directory. SHA256:
`acf99f221b7fee25b8c2f8fc1ea709058900d69942a73da0ae0887c7d7ef893a`.
The file contains 7,462 distinct five-card rank classes in strongest-first order:
6,175 non-flush classes and 1,287 flush classes.

The external verification script read each reference row, constructed valid
representative cards, and checked DanGG's score5/compareScores against all
7,461 adjacent class relationships. It also checked 22,386 suit rotations.
All passed. The file remains outside Git; no reference table, descriptions,
client algorithm or artwork is distributed here.

For CI, independently enumerate every rank multiset with at most four cards of
one rank; add a flush variant only for five distinct ranks. Sort those 7,462
classes by DanGG's evaluator and require strict distinctions and the observed
canonical-order SHA256:
`84eae62f2b7819c0e39eb57d779bef4fc6f0010fda60a6e53f8a621b4560c068`.
Canonical keys are descending numeric ranks separated by commas, then `|f` or
`|n`; the hashed sequence has a trailing newline. Only this fingerprint is
retained from the reference ordering.

The regression rejects a deliberately changed four-of-a-kind strength. It
also checks 1,000 deterministic seven-card deals: enumerate all 21 five-card
subsets independently, look up their validated class positions, and require
bestHoldem to choose the strongest class.

This verifies standard five-card class ordering and a seven-card sample,
including the evaluator used by Flip boards and Go showdowns. It does not
establish all 133,784,560 seven-card combinations, betting rules, side-pot
recipient logic, payouts, Short Deck, Omaha or full tournament parity.
