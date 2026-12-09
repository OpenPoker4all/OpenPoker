# Phone table UX correction after the live squeeze test

## Why the previous test was not an acceptance pass

The user rejected the live table experience: overlapping controls and notices made
it unlike the supplied recording. A working WebGL canvas was insufficient proof.
The live inspection found betting controls showing through the squeeze surface,
a prominent closed chat panel over the hero, notices covering cards, and card
inspection persisting after an action timeout folded/sat out the player.

Reference: the user's `Recording-2026-11-18_17-11-15.mp4`, especially 00:49–00:52,
and the recorded footer gestures. The reference has an opaque full-width felt
surface, a separate Open control, a stacked corner bend followed by separation,
and a footer revealed by swiping. DanGG retains its own artwork and branding.
REA confirmed the connected Samsung display and reference application identity;
its browser-target discovery failed. No decompilation or exact reconstruction of
the native application's code is claimed.

## Corrections

- Hide betting/chat controls while inspecting cards; make the phone felt opaque
  and edge-to-edge.
- Keep only a small handle at the bottom when the Chat/Emoticons drawer is closed;
  reserve space for it below betting buttons. Opening still lifts the table.
- Use an accessible card icon beside the hero, clear of the slider and time bank.
- Reserve a compact notice strip below the header, clear of seats and cards.
- Close inspection on fold/sit-out; prevent automatic/manual reopening and queued
  betting actions while sitting out. Keep the recovery footer compact.
- Apply these shared changes to cash and tournaments. No settlement, payment,
  entitlement pricing, or card deformation model was changed.

## Verification

Evidence directory: `/Volumes/XS1000/Work/dangg-motion-review-20261118/`.

- `ux-green/results.json`: six disposable players, cash and tournament tables at
  390×844 and 320×700; no page errors or clipped seats/cards/actions. Drawer,
  emoticons, free 2D, denied/offline fallback, WebGL, drag/release/Open and actual
  timeout cleanup pass. Free → 3D → free produces no marketplace purchase request.
- `ux-phone-native/results.json`: same shared flow on Samsung SM-S926B, Android
  Chrome 157, actual **384×694** browser viewport, no viewport emulation. Normal
  animation timing is enabled. Both modes pass and the tournament waiting HUD
  overlaps neither the board nor action controls.
- PhoneExplorer capture: `Recording-2026-11-18_19-40-53.mp4`; phone screenshots in
  `ux-phone-native/` include cash/tournament inspect, closed, Open, emoticons,
  normal table, waiting HUD and timeout recovery.
- `ux-final-targeted.log`: 54/54 layout/action/stage/squeeze tests.
- `ux-final-server-tests.log`: 1,433/1,433 server tests. The final extra automatic
  fold/sit-out guard was subsequently checked with targeted tests, typecheck and
  the physical-phone flow.
- TypeScript and production build pass. Vite retains the existing >500 kB bundle
  warning; this change adds no dependency.

The harness previously forced 390×844 on the physical phone, allowing content
below the real visible browser area. Those emulated phone recordings are not
native visual acceptance evidence. Phone mode now leaves the viewport alone and
reads its actual dimensions. Tournament fixtures are created after cash checks
so they cannot time out in the background while unrelated checks run. Animation waits track entry and drawer transitions rather than unrelated countdown
transitions. The populated-table check and screenshots are included in CI. Only the
disposable fixture uses extended clocks. Live clocks are unchanged.

Reproduce from `app` with existing dependencies, choosing an external scratch
folder for `ARTIFACTS_DIR`:

```sh
node --test server/phone-layout.test.js server/table-phone-actions.test.js server/table-stage.test.js server/squeeze-surface.test.js
pnpm exec tsc --noEmit
ARTIFACTS_DIR=<scratch>/browser node tools/table-reference-browser-smoke.mjs
PHONE_DEVICE_SERIAL=<connected-device> ARTIFACTS_DIR=<scratch>/phone node tools/table-reference-browser-smoke.mjs
```

Phone mode uses an existing Chrome debug forward at localhost:9223, adds only its
sandbox reverse ports, and removes its own tab/ports at completion. It preserves
other phone tabs. All players, billing and chip balances in this harness are
disposable. Play Money WebGL access is a preview, not proof of paid enforcement.

## No extra charge

Read-only live database snapshots before and after the session matched exactly:

| Record set | Rows | SHA-256 of ordered rows |
| --- | ---: | --- |
| Service-credit accounts | 1 | `1b1007e1b89a808297d1ef5b9f6cbb7959ea03fb00d78e00f47e6de77276b7a5` |
| Service-credit ledger | 21 | `b71ae763f28b3f51f7f44749c9f5251dfddecde0ff65d6bea270ee9dabd6582a` |
| Organizer Cash Chip accounts | 21 | `e80694438cedd21a64ec59311a022e87e2810786ad4afec1f99ad061c979da4b` |
| 3D entitlements | 1 | `7fcb02f3dba9bbd543b8a27b3f76430c6ed2187cbe1f1aef356325051608a5f9` |

No credit posting, purchase, renewal, Cash Chip table start or deployment was
performed for this correction. The previous monthly entitlement remains intact.
Initial live Play Money timeout play can change demo chips; it does not change
organizer Cash Chips or service credits.

## Remaining acceptance

These checks establish the corrected control separation and interaction, not an
exact replica of every GGPoker screen or its physics. The existing constrained
bend, artwork and lighting remain as documented in [3D squeeze](2026-11-18-3d-card-squeeze.md).
The user should compare the new phone capture against the original before release.
Paid Cash Chip gameplay on the corrected build, iOS, thermal endurance, all-in
multi-board choreography and production deployment were not part of this run.

## Local visual-review correction: transparent squeeze

The user's 22:11 phone screenshot rejected the opaque felt panel and its visible
rectangular seam. This explicitly supersedes the opaque-background choice above.
The phone squeeze now has a transparent background and hides its separate felt
image; the existing cash/tournament table stays visible behind the cards. Betting
and chat controls remain hidden during inspection. The populated-table browser
assertion now requires transparency and no visible felt image. This follow-up is
local only; PR #18 remains unmerged and no production deployment is authorized.

## Local visual-review correction: independent controls

The user's 22:14 screenshot requested no decorative backgrounds behind table
assets. Phone top-bar icons, Take Seat, player/action/pot labels, countdown labels,
bet buttons/input, drawer controls and Open now render without filled panels,
border images or box shadows. Card faces, portraits, chip artwork and functional
slider/countdown graphics remain. Text shadows keep labels legible; touch bounds,
focus outlines and selected-state underlining remain. Browser regression checks
inspect computed backgrounds in cash and tournaments. A read-only inspection of
the live local phone tab found zero remaining panels among 13 displayed top/seat/
pot controls. This is still local review only, with no push, merge or deployment.

## Local visual-review correction: return cards as particles

The user requested revealed cards to dissolve, move to the hero's table hand and
reform, instead of sliding/disappearing. The shared squeeze finish now samples
coloured fragments from its rendered card canvas, moves them on short curved
paths to the real hero card bounds over one second, and fades in the seated hand
as fragments arrive. The hand remains mounted but visually hidden during squeeze
so the destination geometry is stable. Both free and 3D renderers use this finish;
reduced motion reveals directly. Cancellation removes the canvas, cancels its
animation frame and restores styles without a delayed completion callback.

Header and footer still had backdrop blur even after their fill was transparent.
The phone override removes both blur layers and footer pseudo-element backings.
A read-only check on the actual local phone page confirmed both backdrop filters
are `none`. The USB reverse ports were restored after the connection dropped.

Validation: 87 targeted tests, TypeScript, production build, existing 3D renderer
smoke (including context loss, single completion, teardown and reduced motion),
and populated cash/tournament browser checks. The latter assert visible particle
pixels, cleanup, the real hand becoming visible, interruption without a delayed
callback, reduced-motion return, and no header/footer blur. Evidence is under
`ux-particles/` and `ux-particles-renderer/` in the existing external evidence
folder. Physical-phone visual acceptance of the new motion is still the user's
next review; no new hardware performance benchmark is claimed. No push, merge,
production deployment or payment operation occurred.

## Local follow-up: transparent player controls and amount toggle

User requested retaining own/opponent profile controls without the covering card,
and exactly two amount views. Player details now remove the scrim, blur, panel
backgrounds and borders; note editing and profile actions remain. Tapping a stack
or the main pot toggles the shared amount/BB preference; keyboard Enter/Space
also works. Removed Both from settings and normalized old Both preferences to
chips. Tournament amount labels support BB; tournament bet input remains raw chips.

Particle return is now 850 ms with smootherstep travel, fewer fragments, cached
paths/colors and an overlay pixel ratio capped at 2. Card renderer quality is unchanged.

Validation: six chip-display tests pass; TypeScript and diff checks pass. Existing
phone browser, offscreen disposable DOM fixture: transparent player panel styles
and no backdrop blur confirmed; current formatter returns 50.0 BB for 5000/100,
legacy Both returns amount only. Particle completion callback fires once, overlay
is removed, repeated cancellation produces no callback or leftover overlay.
A fresh full browser sandbox was deferred by the storage reserve guard; existing
runtime checks do not establish visual approval or a performance benchmark.
Local preview remains running. No push, merge, production deployment or charges.
