# EGM table review and resolution

Scope: local DanGG table redesign. Three fresh-context reviewers completed; instruction-file exclusion is not established by fresh conversation isolation. This is a targeted review-loop pass, not a claim that all five pipeline stages ran.

| Finding | Decision | Resolution/evidence |
|---|---|---|
| Design: spectator footer crowded | PROPOSE FIX | Full-width status row above buttons. Live browser geometry passes four mobile widths. |
| Design: hero identity obscured | CONTEST specific hero identification; accept general occlusion concern | Screenshot was observer mode. Active-hand geometry checks remain required. |
| Design/codebase: breakpoint coverage | PROPOSE FIX | Explicit device matrix added. Nine-seat fixture reproduced a 360px clipped edge; minimum margin corrected; six desktop widths pass. |
| Design: CSS ownership unclear | PROPOSE FIX | Shared theme owns colours; duplicate desktop action cosmetics removed. |
| Readiness: obsolete manual reveal test | PROPOSE FIX | Replaced removed `.inspect-cards` with new-hand automatic reveal lifecycle. Cash and tournament integration checks pass: automatic 3D reveal, particle completion, restored hand, disable/no purchases; drawer and real action timeout also pass. |
| Readiness/design: document lacks boundaries/criteria | PROPOSE FIX | EGM remediation contract added, with allowlist, non-goals, alternatives and acceptance matrix. |
| Codebase: theme import after render | PROPOSE FIX | Grouped with other stylesheet imports. |
| Design: palette evidence overstates full contrast | PROPOSE FIX | Palette ratios explicitly separated from rendered-state and device verification. |

Reference source: `DansiDanutz/GGPoker-clone` source-level comparison is documented in `egm-clone-reference-map.md`. It informed hand-keyed reveal cleanup; it is not treated as a native or payout oracle. The squeeze effect now cancels/remounts when hand identity changes so an old access callback cannot mount an old hand's cards.

No merge, push, deployment, production payment or balance operation occurred.

## Final verification and limits

- 86 focused tests passed; TypeScript and production build passed (existing bundle-size warning).
- Disposable six-player cash and tournament browser rehearsal passed at 390×844 and 320×700 with no browser errors.
- Spectator footer matrix passed at 320/360/390/430px. Nine-seat desktop fixtures passed 360/500/600/760/761/900px after minimum edge margin repair.
- Screenshot follow-up identified a 320px hero-card edge issue. The portrait hero anchor moved from 18% to 20%; repeated cash/tournament capture passed and shows the inset. A regression assertion requires at least four pixels of left clearance.
- The phone was in another app at the device check; no controls were touched. Physical gestures/orientation and iOS hardware remain unverified in this pass.
- Clone comparison was source-level. Three-board payout sequencing remains a separate regression target; this pass does not claim native gameplay parity or financial reconciliation.
- EGM follow-up is bounded, not an assertion of perfect appearance or complete WCAG conformance.

Evidence directory: `/Volumes/XS1000/Work/dangg-motion-review-20261118/egm-table/`. Additional screenshots/check scripts remain in its parent review directory. Approximately 2.5 MiB of table captures and 104 KiB of renderer evidence; existing build output reused.

## Physical-device and multi-board follow-up — 19 November 2026

- Engine-generated disposable two-board/six-seat, three-board/nine-seat and shared-board fixtures pass at 320×568, 390×760 and 430×900. Assertions check board order/highlight, remaining pot, exact recipient and amount of each transfer, no replay on repeated snapshots, reduced motion and 200-chip conservation. These are engine/UI fixtures, not production ledger evidence.
- Fixed the reproduced first-board/side-seat overlap on 320px screens with 24×34px cards and 2px gaps below 361px. Removed the aggregate WIN overlay for multi-board results; individual board/winner labels remain. Regression checks pass.
- Removed the obsolete mobile-landscape rendering case: mobile landscape is intentionally blocked. Orientation and stage unit tests pass (28 tests); this does not claim desktop multi-board visual verification.
- Physical Samsung SM-S926B cash reveal, particles, hand restoration, disabling without marketplace purchases and actual action timeout passed. Early tournament attempts exposed an interrupted/backgrounded tab and mouse-emulated gesture ambiguity. The harness now dispatches touch swipes on hardware and starts observing particles before tapping Open, preventing a short animation from being missed after command completion. Final device result is recorded separately below.
- TypeScript, harness syntax and diff whitespace checks pass. No dependencies, production charges, push, merge or deployment.

Evidence: `/Volumes/XS1000/Work/dangg-motion-review-20261118/egm-three-boards/results.json` and `/Volumes/XS1000/Work/dangg-motion-review-20261118/egm-physical-phone/`.

### Final hardware result

The final physical-phone rehearsal completed successfully (exit 0) at the Samsung's actual 384×694 CSS viewport, without viewport emulation. Both cash and tournaments passed automatic WebGL reveal, particle completion, restored hero cards, disabling without marketplace POSTs, six-player layout and Chat/Emoticons touch swipe checks (open, close, horizontal non-toggle). Cash action timeout clears pre-actions; tournament waiting HUD avoids board/action overlap. No page errors. The Open test uses a touch at the rendered button center instead of Puppeteer's scroll-into-view element tap, which was unreliable on this fixed overlay. This is automated physical-browser interaction, not a claim of subjective recording-perfect physics or manual finger calibration.

Final artifacts total approximately 21 MiB on XS1000. No new dependencies or build directory. Phone test tab, its sandbox and its port reverses were closed by the harness. A proxy ECONNRESET was emitted during teardown after successful assertions; the command exited 0. Desktop multi-board visuals, iOS hardware and listening to board sound cues remain outside this follow-up.

## All-in explanation and interchangeable footer — 19 November 2026

- Multi-board winner presentation gains exactly 5,000 ms total, divided across board results with integer-millisecond timing. Server dealer messages and next-hand scheduling match the frontend. Current board labels animate gently and include each winner's chip amount; reduced-motion disables the movement.
- Added public all-in equity at betting lock. All remaining contenders are tabled before publication. Exact with at most two cards remaining; deterministic preflop estimates have an ≈ marker. Percentages represent pot-weighted expected share (including ties, side pots and dead money), frozen at lock, not live street-by-street odds. The shuffled future deck is never used. Labels clear after result presentation.
- Expanded footer state is preserved: during the player's turn, betting controls occupy the bottom area and tool icons are hidden; after acting, Bet presets/Chat/Emoticons return. Opening the presets sheet does not place an order. A sheet already open when the turn starts is dismissed.
- Verification: 39 focused equity/pacing/award tests passed, then an additional deterministic side-pot/tie test passed (40 total focused cases). TypeScript and diff checks passed. Browser fixture passes menu replacement/restoration, nine two/three-board layouts, equity visibility/clearance, per-board pot amounts and no duplicate payout animation.
- Broader backend suite during this pass: 1445/1448 passed; remaining assertions concern prior checked-river auto-muck behavior, hero-peel source shape and topbar-history ordering. Not a green full-release gate. Build not repeated; helper disk admission held build growth. Omaha preflop synchronous estimation measured ~312 ms in isolation; concurrent-table load is not verified.
- Evidence: `/Volumes/XS1000/Work/dangg-motion-review-20261118/allin-equity-boards/results.json`.
- Local API restarted at port 61148 against the existing disposable sandbox data; phone reconnected with six seat slots. Replacement API PID is recorded as `apiPid` in local-review-state.json and must be stopped separately when retiring this preview (the original sandbox parent owns its previous child). Frontend still serves port 61142. No production changes, paid charges, push or merge.

## Pinned tools and slower runout beats

Added a persisted “Keep extended” toggle. With it on, the expanded footer remains reserved, while tool buttons move to a compact row below the betting buttons during the player's turn. With it off, the tools are replaced during the turn and return afterward. Phone geometry exposed footer overflow after adding the toggle; reduced header/padding now keeps all three tools inside the actual 384×694 viewport.

Multi-board runouts now add 1,000 ms before the turn, 2,000 ms before the river, and 1,000 ms to the gap between boards. Already-dealt cards are not delayed again. The five extra seconds for result explanations remain. Client/server pacing parity and next-hand guards pass all 12 pacing tests. This timing change is for the existing two/three-board presentation; ordinary single-board pacing is unchanged.

The local API was restarted to load these timing changes; replacement PID remains recorded in local-review-state.json. No production deployment.

Pinned footer final layout: tool icons occupy a 36px compact row beneath the betting buttons (44px reserved), rather than above the buttons where they could conflict with the quick-raise column. The last nine-case browser run verified pinned/unpinned turn transitions and viewport bounds with the slower all-in schedule. Per-board payout chip motion now starts at the highlighted board's center, then follows the existing winner-seat trajectory; ordinary single-pot origins remain unchanged. A regression assertion checks the board-origin coordinates in addition to winner/amount/duplicate checks.

### Local board outcome markers and session recovery — 19 November

The local player's numbered green win/shared and red loss markers sit to the right of their nameplate. Each marker appears 500 ms after its board's final deal starts (after the card lands), independently of the later payout presentation, and persists until the next hand. Opponents do not receive these markers. Payout settlement is unchanged.

A preview tab previously cleared the shared authentication token when its own session had not entered the app. Opening a fresh tab now leaves the active tab's token intact; that fresh tab still displays login. A WebSocket `login required` response clears stale table state and routes to login. The phone resumed fresh hand updates; the cross-tab token-preservation check passed.

The final loss glyph is thumbs-down (👎), with red styling; win/shared remains green 👌. Only the local player's markers render, immediately right of their nameplate. Expanded tools now reduce the measured rail height instead of translating the whole table upward. On the connected 384px phone the top avatar starts at 84.5px, below the 46px header (previously -36.9px, clipped behind it). The tools dock is included in the existing resize observer.

User rejected the reduced table size. Reverted the rail-height reduction and its small-screen scaling experiment; restored the previous 560px phone rail. In expanded mode the table title now sits under the left menu, outside player nameplates, and the leaderboard ribbon is suppressed to avoid overlap. Connected phone check: rail 560px; title intersects no avatar or nameplate. The superseded compressed-layout browser test failed; do not use it as release evidence.

### Winning five per board

Ordinary showdowns retain the existing best-five highlighting. Multi-board hands now evaluate each board's own winners using revealed hole cards, instead of the aggregate winner from a different board. As a board finishes, its selected board cards and the winning hole cards brighten/lift; the later award sequence focuses each board again. No future-board winner is highlighted early. Hold'em board-only hands, Omaha's two-hole/three-board rule, and tied main-pot focus retain the shared evaluator. Eighteen focused evaluation/hand-detail tests pass, including a two-board case with different winners and five selected cards each.

## Menu release checks

The disposable browser audit confirms sit-out acknowledgement and exclusion from the next deal, return to play, reservation toggles and menu preferences. Table buttons suppress the browser tap highlight while retaining keyboard focus. The complete server run found three stale assertions for intentionally changed card rendering, Settings/history order and checked-river visibility; targeted corrected tests pass (47 tests). Full release CI remains required before merging. No production balances were used.
