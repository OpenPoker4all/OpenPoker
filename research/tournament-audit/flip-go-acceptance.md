# Flip & Go acceptance evidence

Status: incomplete. The 2 December native cycle below now has all A–H
qualifying outcomes, both closing Go hands and all 44 completed place awards.
The regression tests reproduce the observed ending; this is not a universal
payout or native wallet certificate. Version and rollout details in older
sections are historical checkpoints, not the current deployed build.

| Requirement | Observed reference / current validation | Remaining limit |
| --- | --- | --- |
| 1–5 purchased stacks per flight | Entry tests; browser admin-created event, 4 stacks across 8 flights, 3520 debit/refund | Physical Android guest entry and native1–5 stack selector observed; source paid purchase receipt absent; no paid reference entry made |
| A–H flight timing and Go start | Romanian mobile clock captures; flip-flight-clock.test.js | Other regions and operator schedules unverified |
| Re-entry across flights and merged stacks | B/D/E repeated qualifiers match 76000/58000/55000; Stage D reference tests | Historical 13:05 H remains missing; the new 2 December A–H cycle is fully reconciled below |
| Discard and Flip boards | Recorded Stage D seven hands; source award/side-pot tests | Unseen folded/discarded cards remain unknown |
| Later-hand bonuses | Source later three-way and heads-up flushes; bonus tests | Source purchase bases explicitly inferred where receipts absent |
| Every Go qualifier paid | Full 68-place 10000 ladder observed; fixed-head 488-entry run checks every wallet award | Generic unobserved field sizes use fallback; scaled pool rounding not source-proven |
| Eight-seat Go, nine-seat fresh final | Source rules, room tests, four mobile rendering cases; fixed bot run saves three nine-seat hands | Live13:05 table10 directly observed with nine seats; stacks+pot=2829000. Transition animation missed; completed results captured through place68 |
| Go standard betting and hand history | TM6721817820 folds, TM6721817974 checkdown, and final TM6727921894 reproduce awards/stacks | These hands do not prove every NLH edge case |
| Blinds and breaks | Source five-minute levels and current hourly break; post-break stack and room tests | Current13:05 resumed after14:00; four remaining at14:25 retain2829000 chips. Completed results captured; all68 posted awards total10000 source minor units |
| Deals | Recorded pre-deal ladders; ICM and atomic-approval tests | Unobserved rounding/negotiation variants not certified |
| SuperAdmin creation and flight inspection | Disposable browser creation/refund fixture passes; source-derived qualifier summaries | Does not certify all other tournament formats |
| Running/completed results and roster paging | API tests and browser assertion outputs | Fresh7ef1898 rerun passes320/390/1280 and exits0; previous teardown hang did not recur. Synthetic browser fixture; bot accounting verified separately |
| Complete bot run and accounting | Current cb18fe2:1829 server tests pass locally and hosted; hosted488-entry run saves211 Flip rounds and48 Go hands; all68 wallet awards reconcile | Synthetic bot actions; source final wallet receipts unavailable |
| Latest source regression | 7ef1898: final-hand and checkdown tests pass; final pot236016 plus retained2592984=2829000 | Hand regression alone does not verify all68 wallet awards |
| Private main / deployment | PR154 merged; CI46421518689 green after one unchanged-head retry of an HTTP ECONNRESET; private preview health and frontend report cb18fe2 | Private preview preservation verified:306 hands,1854 transactions,561 balance rows unchanged. Public-upstream promotion and production approval remain separate; source gaps remain |

Durable full-run evidence is external to Git under /Users/davidai/Documents/ChatGPT/DanGG/flip-integration-final-68.json, with checkpoint flip-integration-checkpoint.json. Source screen captures are under /Volumes/XS1000/Work/dangg-playgg-reference/. Only digests and independently written tests are committed; no proprietary source code/assets are copied.

Next: reconcile the missed Flight H using a newly observable full flight cycle if historical results cannot be recovered; resolve source rule gaps rather than treating the fallback as parity; prepare selected public promotion only after source gaps and release requirements are addressed. Do not advance to another format while this acceptance remains incomplete.

Completed source event: 30 November 2026, 13:05–14:29 RO, duration01:24:59. Final-hand replay TM6727921894 (SHA256 c3b962cae4e276b03cf6e673dcfb0bcfccc6703e32c03fc85918b7eb53032c0b): Baja_sasa KcTc versus Enjoy77 Ah9c, board Qc4sQd7hKs, pot236016. Completed results top15 capture SHA256 a50403faff0468f81231634a8476ddc638636f605d3c7f33606cf8c62b4898cb. Posted top3 awards1394/1083/862 match the locked ladder; all68 posted awards total10000. This establishes displayed results, not other players private wallet receipts. Full screenshot manifest: external flip-go-completed-results-evidence.json.

Rollout evidence: external flip-ci-recovery-checkpoint.json and rollout-cb18fe2-preservation.json. The initial hosted68-field audit stopped with HTTP ECONNRESET after17 saved Go hands; an unchanged-head retry passed. Cause remains unproven; no payout assertion was bypassed. Physical phone screenshots confirm guest deep-link return, flight sheet and stack options1–5; no phone purchase submitted (balance0).

### Completed 14:05 field — 30 November 2026

REA phone observation: Romanian 0.05 Go, 2,417 stack purchases, 667 unique
entrants, 76 Go qualifiers, finished 15:54 (01:49:41). All posted prize bands
sum to the locked 12,500 minor-unit pool. DanGG reproduces this exact
whole-PLAY ladder. General payout formula and other-pool rounding remain
unverified. Players confirms places 1–15 individually; lower recipients
are not yet individually captured.

Main-detail evidence `ev_bfd4916f72238b95c71481b4598e5520e93afd9260c6498cf086dad2eb8abc8b`,
SHA256 `1ea90ce91419b0c0dcc7f2f8f8ec760773143fe932a076ed02e750e811a19694`.
Players screenshot SHA256 `bf00e7c54f6982b2ba4c975bb6357e790cbb4d45c47e8bdb18346ae7caef34f2`.
External originals: mobile-go1405-detail and mobile-go1405-players-top
under the existing reference directory. Regression failed on the old
fallback, then passed all 76 exact awards and pool conservation.

The disposable 76-qualifier bot audit completed: 552 paid entries across
eight flights, 233 saved Flip rounds, 50 saved Go hands through the final
hand. Every ranked recipient matched its observed prize, all 76 credits
totaled 12,500 PLAY, and all 552 ending wallets reconciled with buy-ins,
fees and payouts. It also checked chip conservation and a saved nine-seat
final-table hand. CI now runs the same field and retains its replay artifact.
This synthetic run does not reconstruct the source event's individual hands.

### Flip spectators

The recorded Stage D table was observed without a paid entry (see
flip-stage-d-reference.md). The preview's Flip action block omitted Watch
and its watch endpoint only recognized Go rooms. Added a read-only Flip
view with flight/table selection, player stacks plus Flip Bonus, current
face-up Flip cards, settled boards, awards and uncalled returns. Predealt
boards remain excluded. Go Stage continues through the existing observer.
Guest/private access and discard/wallet isolation tests pass; browser
Watch flow passes at 320/390 and exits zero. The text/table view closes
functional access; reference animation and table-design parity are not
claimed. Private preview rollout was verified at commit e4b1caea3f145bed21b78b605f2bd8ef05071eec (build 20261130160925). Public production rollout is not claimed.

Settled spectator hands now retain each player’s kept hole cards beside the
boards and awards. A regression failed when those cards were omitted, then
passed after the view included only the settled result’s hole-card pairs.
The 320/390 browser check also asserts the displayed kept cards.

### Automatic discard cross-check — 30 November 2026

The official [Flip Stage FAQ](https://help.ggpoker.com/article/Flip-Stage---Frequently-Asked-Questions) specifies that an expired selection drops the lowest card, except that a pocket pair is preserved by discarding the singleton. DanGG’s timedFlipDiscard follows these rules. The existing regression checks a pair below its singleton (6-A-6) and an unpaired hand (T-2-K); both pass. This is published-rule evidence, not an observed paid participant timeout.

### Resumed native phone check — 30 November, 23:25–23:30 EET

PLAYGG Android RO, 0.05 Flip Stage C table 6. The native spectator hand-history
viewer exposed complete cards, discards, both boards, forced posts and awards.
No reference buy-in or account transaction was submitted.

- TM6727434521: eight starting stacks 2000/3000/1000/1000/5000/5000/4000/5000,
  no bonus. Boards 8h4h3d6dKs and Ad5dTh9h9d. Observed survivors 7000 and19000.
- TM6727434527: Ah6h versus Kc8d; board 5cTh8h4c2c. Contested pot14000
  goes to the second player, whose uncalled12000 remains. Sole qualifier26000.
- Native first-hand history SHA256
  `5a6c5dce67d345b9ed354574742ca04bd5325d69cd6016be89b0702facb2d6c2`;
  REA `ev_ec1c371604e30616653f3596ce66268091dc85f2baaaae577fbfc9a8b4a8d389`.
- Native final-hand history SHA256
  `5894d08d2749c1d10d7ffc33632f1af80067f09707a20279cef48468faa968f3`;
  REA `ev_e0cd7cfacc991cd943b13642993f9cff7a0de54968aa8c04297afcf4f4f16da7`.

`flip-pot.test.js` replays both native hands against these observed outcomes.
`flip-events.test.js` verifies final-hand persistence, displayed pot, returned-chip
recipient, 26000-chip qualification and idempotent advancement. Internal Flip round
records retain their historical gross `pot` for existing replay contracts. New hand
rows use `meta.potSemantics=contested-v1`, a contested `pot`, and
`result.totalCommitted`; legacy player/admin histories project gross pots without
rewriting stored hands. Live audit asserts pot + returns = commitments and
pot = board awards, separately from qualifying-stack conservation.

The full native62-level Flip blind schedule was also captured; its numeric values
match the existing Go profile. Forced-post/dealer presentation, initial dealer policy,
participant timer behavior and unobserved Go payout templates still require work.
No generic odd-chip ordering rule or paid source wallet receipt is certified.


### Forced posts and persisted presentation hold — 1 December 2026

New Flip sessions persist dealer, occupied-seat SB/BB, capped antes/blinds,
posted pot and chips behind. The existing native C fixtures verify 500 posted
with eight seats and 350 heads-up; level-three heads-up posts 530. Posts are
visual commitments within gross all-in stacks, never a second chip deduction.
Legacy sessions retain their original NULL metadata. Initial dealer selection
is randomized; PLAYGG's initial-selection algorithm remains unverified.

The observed Stage D recording at 01:35 EET preserves a roughly 3-second
reveal transition and 15-second readable winner settlement. DanGG now persists
an approximate 18-second hold before the next 30-second choice window, including
the final Flip settlement before Go. Reload cannot expose next-hand cards or
submit early. This does not certify exact participant animation timing.
Phone recording: Recording-2026-11-30_23-34-48.mp4 in PhoneExplorer Recordings.
REA observation ev_d9b6c845f5b88c0ca5f21c82d022ce73d8f65dd6ad283cd5674fcb5dc42b5321;
PNG SHA256 139803c004951d95118d3616ef655067b589bf6767cd9405a123930f5b2c3985.

The disposable real-timing audit finished 12 purchases, four saved Flip rounds
and the final Go hand, with 1,200 chips in payouts (678/522). The ordinary
accounting replay compresses only its disposable database presentation timestamps;
`--real-timing` exercises production holds. No production timer bypass was added.

Completed results now use saved settlement receipts and target-stack hand
qualifications; equal-ticket qualifiers are labelled Qualified without invented
relative places. Winners link to member trophy totals and a wins ranking.
Explicitly bound satellite tickets reserve the winner's target seat exactly once.
Unbound legacy tickets retain their existing meaning. Mobile LIVE clocks show
only the red remaining time.

### Bonus and survivor-button reference — 1 December, 02:25 EET

Native spectator histories TM6727926352 and TM6727926359, Stage C table 2,
show a 6,000-chip flush bonus on a 3,000-chip purchase, two complete boards,
a tied main pot and unmatched returns. The new independently transcribed
regression reproduces every resulting stack: first 14,000/12,000/4,000/2,000,
then 2,000/23,000/7,000. Gross chips remain 32,000; contested pots are 28,000
and 30,000. Dealer moves Taylorcbs → Bully5886 → GUF-004 as occupied seats
are eliminated; forced pots move 500 → 400 → 375.

First-history REA ev_e55c8117892a30373d0038856faef84215fcbca28dba6a93e05f3b0faf8b6e38,
PNG SHA256 bd93d6cf3e81b404b070788e7a4d3e6f152c6bcdf724594c84aaa883b01b73ae.
The second history explicitly identifies Bully5886 BTN, KingRedex SB100,
and GUF-004 BB200 (PhoneExplorer 02-32-35-839.png).

The new recording also measures roughly 35–38 seconds from all-in effects
to the next stable discard view, including runout animation and about 9–12
seconds of readable awards. DanGG's 18-second pause prevents immediate
next-hand exposure; it does not reproduce this full native animation sequence.
Initial dealer selection remains unseen because observer access opens after
tables are created and the first deal has begun.

### Completed A–H cycle and Go ending — 2 December 2026

The Romanian 07:05 Go completed at 08:37, duration 01:32:33. All eight
flights were observed: 1,217 stack purchases plus 588,000 derived Flip Bonus
chips produced 1,805,000 qualifying chips. There were 45 qualifying flight
occurrences and 44 combined players; the repeated qualifier carried 77,000.
The native 332 displayed entrant count equals the sum of per-flight entrants,
not an established globally distinct account count.

All 44 completed displayed prizes were individually captured and sum to 5,720
reference minor units. First/second/third are 971/738/571. Tenth 95 and
eleventh 84 disprove the earlier 94/85 rounding prediction. PR #200 implements
only this exact observed 44-player/5,720 pool; generic other-pool rounding
remains unverified. Its 312-paid-bot exact-head run completed 121 Flip rounds
and 24 Go hands, and all 44 ranked wallet awards matched. The individual
native wallet receipts were not observed.

`fixtures/native-go-ending-20261202.json` and
`flip-go-native-ending.test.js` replay two actual ending hands:

- TM6734901863: three players, 14,000/28,000 blinds and 3,500 per-player ante.
  The 52,500 forced pot becomes 241,500 preflop and 713,364 at showdown.
  Ac9d beats KcJc on Tc8d3c8h8s. The third player folded before the flop;
  its unseen cards are explicitly synthetic in the test. The two survivors
  retain 984,062 and 820,938, totaling 1,805,000.
- Final hand (source hand ID not observed): Tc9c versus 8c6d on
  3hAc7c5c4d. The 63,000 pot after preflop/check-through flop faces a 63,000
  turn bet, raise to 204,750, short all-in re-raise to 236,624 and 31,874 call.
  The 536,248 pot plus 1,268,752 behind gives the flush winner all 1,805,000
  chips. Video and screenshot SHA-256 digests are retained in the fixture.

Seats are normalized by observed clockwise roles. These tests do not establish
absolute native seats or initial-dealer selection. All prize recipients are
observed UI results, while only selected native hands were captured; this is
not a replay of every native flight or every Go hand. The existing 38-second
two-board hold is supported by the Stage H wall-clock boundary; the 18-second
single-board duration and exact animation thresholds remain unverified.
