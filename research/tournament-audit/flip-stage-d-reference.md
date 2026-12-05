# Recorded mobile Stage D settlement reference

Observed PLAYGG Android RO 0.05 Flip Stage D, 30 November 2026, table 3,
12:36–12:42 EET. Spectator only; no buy-in or wallet action. Source recordings:
`Recording-2026-11-30_10-36-31.mp4`, `Recording-2026-11-30_10-37-39.mp4`
and `Recording-2026-11-30_10-39-26.mp4`;
PhoneExplorer recording metadata retained in the task evidence workspace as
`mobile-flight-d-recording-2.json` and `mobile-flight-d-recording-3.json`.

## Six-way hand before the three survivors

The 12:36:35 frame shows gross stacks 10,000 / 3,750 / 11,000 / 11,250 /
8,000 / 10,000 (top-left / top-right / middle-left / lower-left / lower-right /
bottom). Posted amounts are SB100, BB200, and six antes of25; gross total
54,000. Kept cards are Jh 6d / Jd 9d / Kh Th / 2d 2h / 7c 6c / Ks Qh.
Boards `7h 9h 5h 7s 5s` and `Tc Kc Ad 8h 8d` are fully visible by12:37:10.
Four contested pots of22,500 / 21,250 / 8,000 / 2,000 plus an unmatched250
reconcile to54,000. The12:37:22 frame independently shows only middle-left
31,875 / lower-left250 / lower-right21,875 surviving. These become the
three-way starting field below. No bonus increment is inferred for this
already-started hand: the lower-right three-card straight flush was present
when observation began, so any earlier credit lies outside this recording.

## Three-way hands before heads-up

Here IDs 1/2/3 mean left / lower left / right. The first recorded three-way
hand has gross stacks 31,875 / 250 / 21,875 and kept cards Ad Qs / Th Tc /
As 8d. Boards are `6h Ts 4s 4c 7s` and `Jd Jc 7h Ac Jh` (complete in
12:37:55 frame). Main pot 750 and side pot 43,250 are split across boards;
10,000 is returned to the left player. Subsequent source stacks are
42,626 / 375 / 10,999. This checks odd-chip recipients as well as conservation.

The next deal shows Ad Td 6d at the left seat, with 52,501 behind, SB100
and ante25: gross 52,626, exactly 10,000 above 42,626. Other gross stacks
remain 375 and 10,999. The flush bonus is thus attributed to the left seat;
the 5,000 purchase base remains inferred, not independently receipt-verified.
Kept cards are Ad Td / Ks 6c / 8d 8h; boards `6h 4s 4c Qc 5d` and
`Jc 4h 2c Jd 5s` (complete in 12:38:58 frame). Source main pot 1,125 plus
side pot 21,248 is awarded to the right player; 41,627 returns to the left.
Result 41,627 / 0 / 22,373 becomes the heads-up starting field below.

## Heads-up through qualification

Anonymous seat 1 is the left player; seat 2 the right player. All quantities
below are tournament chips, not wallet awards. Each row is one heads-up board.

| Source time | Kept cards (1 / 2) | Board | Contested pot | Unmatched return | Next stacks (1 / 2) |
| --- | --- | --- | ---: | --- | --- |
| 12:39:31 | Ah 7h / Ac 6d | 8s 8c 9s Jc 4d | 44,746 | 19,254 to 1 | 41,627 / 22,373 |
| 12:40:03 | Qs 7s / 5s 4c | 7d 8s 6h Tc 6c | 44,746 | 19,254 to 1 | 19,254 / 44,746 |
| 12:40:39 | As Qd / Kc Jc | 6s 4h 7d 5d Tc | 38,508 | 27,492 to 2 | 38,508 / 27,492 |
| 12:41:21 | Js 6c / Ac Ks | 4s Jd 3s Qh 2s | 54,984 | 11,016 to 1 | 66,000 / 0 |

The 12:39:38 next-deal frame shows 41,402 behind plus 200 blind and 25 ante
for seat 1, and 22,248 plus 100 and 25 for seat 2. This independently confirms
the split pot left gross stacks unchanged.

Before the third row, the 12:40:15 frame shows seat 2 dealt Kc Jc 9c,
`BONUS x2` and an explicit 2,000 award. Before credit, posted stacks are
19,104 + 120 + 30 and 44,476 + 240 + 30 = 64,000; after credit total is
66,000. The later 12:41:00 deal shows 38,238 + 240 + 30 and
27,342 + 120 + 30 = 66,000. Thus the award and recipient are observed.
The purchase receipt is not visible; the 1,000 base supplied to flipBonus in
the regression is consistent with the displayed x2/2,000, not separate
verification of the original purchase.

The final board is followed by a source tournament-ended dialog identifying
the left player as winner (visible by 12:41:33). At 12:50, the completed Players
tab independently confirmed the winner's 66,000 carried chips. Its PNG SHA-256
is `5455c28fd77ded479ef428b21ff2bb6df46f721138c7ad1dafef69ce239ba7ae`
(REA evidence `ev_6758b6a108ca9108e3fba9aa6328a0c801528c0e69bd823a0ab4ff535a4b9458`).
All nine qualifier stacks are 66,000 / 55,000 / 50,000 / 42,000 / 34,000 /
29,000 / 29,000 / 28,000 / 28,000, totaling 361,000. The flight main shows
262 stack entries, 72 unique players, and duration 00:06:21. The 99,000 above
262,000 purchased chips is aggregate bonus growth, not independently attributed
bonuses for every table. The main-tab three-row preview still showed the
winner's prior 38,508; the full completed Players tab is the settled evidence.

Coverage limits: this records the last seven hands of one Flip table, not the
whole flight or Go event. No wallet payout, discard timeout, cross-flight
merge or final Go hand is proved by this sample.
Regression expectations use source next-deal stacks and visible awards;
DanGG's evaluator remains the implementation under test.

## Go carry-forward observation

At the13:05 Go start, the Players tab showed the recorded qualifier with
66,000. Three repeated qualifiers independently matched the captured flight
sums: B37,000 + E39,000 =76,000; D28,000 + E30,000 =58,000;
B26,000 + D29,000 =55,000. An anonymous-ID regression verifies these
specific source expectations with combineGoStacks. PNG SHA-256:
`953c919e0250836ad40182ec85ff6daa38ca87953a4e16db3e365d78fca104bd`.

The B27,000+C30,000+D55,000 qualifier displayed111,875, consistent with
112,000 less the125 ante, but its table contribution was not observed.
FlightH is missing, and the live roster changes during play (including
transient duplicate rows), so this is not a full-field conservation audit.
The seven-hand sample alone does not prove cross-flight merging; these
separate completed-flight and early-Go captures support the three exact sums.
