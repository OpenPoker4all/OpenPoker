# Flip showdown presentation

PLAYGG RO Android source: 1 December 2026 Stage C table 2, saved hands
TM6727926352 and TM6727926359. The existing recording shows all-in hands,
sequential board runouts, then winner awards before the next deal. REA phone
capture ev_d161d4fed310d273dd31467db3cbc9506129f96f1649fea95c3522a27d0593db
confirms the saved first hand remains available; PNG SHA-256
7453d2d8d5bcfc30c020dace7fd5fedbb9bc04d563b47bacca86e23f62e7f81f.
The phone account alone was inspected; no Mac login or paid reference action.

DanGG now shows the same persisted showdown on the participant and spectator
spatial tables: retained cards, board-by-board flop/turn/river, then each winner's
summed board awards. Uncalled returns are shown separately and excluded from the
contested pot. Eliminations and qualification appear after the presentation,
while the server settles exactly once as before. Hand history remains available
in a disclosure. Reload uses persisted timestamps instead of restarting animation.

This increment keeps the existing 18-second server hold. Its presentation intervals
are approximations, not measured PLAYGG frame timings. The observed native full
all-in-to-next-deal interval was about 35–38 seconds; exact timing, initial dealer
selection and unobserved payout ladders remain acceptance gaps. No format receives
full parity certification from this change.

Validation: timing boundaries (one/two boards and legacy history), original native
chip regressions, participant API no-future-hand projection, and 320/390 mobile
browser checks for staged reveals, no premature winner markers, reload, exact
recipient award totals and unchanged wallets. Existing CI runs the extended
participant browser regression.
