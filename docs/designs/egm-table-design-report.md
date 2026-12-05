# EGM design review — desktop Emerald/table clarity

Mode: REVIEW. Fresh-context audit against the Feature Specification Standard.

## Priority findings

### [Major] Mobile spectator status competes with the primary actions

**Affected scope:** `/tmp/dangg-clarity-mobile.png` (bottom 60 px); `app/src/table-phone-layout.css` lines 169–178 and the rendered phone footer/action bar.

The supplied 390×844 capture shows “You are observing this table…” at the lower left while the red “Take a seat · $500.00” and “Leave” buttons occupy the same footer band. The message is visibly crowded and its final lines sit immediately against/behind the action region. This is a user-facing hierarchy problem: the spectator explanation and the conversion action are both primary, but neither has a stable readable container. The CSS makes the action bar transparent when no action controls exist (lines 177–178), which removes the visual boundary that would separate the status copy from the buttons.

**Recommendation / acceptance condition:** reserve a measured footer row for spectator copy and controls; at 320–430 px widths and short portrait heights, the message must remain fully readable without clipping, overlap, or text behind a button. Add a screenshot or DOM geometry assertion that the status bounding box does not intersect either footer button and that all button labels remain visible.

### [Major] Hero hole cards obscure the hero identity widget

**Affected scope:** `/tmp/dangg-clarity-mobile.png` (lower-right hero seat); `app/src/table-phone-look.css` lines 44–59.

The capture places the large hero cards over the lower-right avatar/plate area: the cards cover the portrait edge and visually collide with the “DoubleBarrel” identity and stack. The CSS explicitly makes the hero cards 92×128 px, gives them negative bottom margin, and positions the plate absolutely beside the portrait. That may match a reference composition, but it causes the live identity and hand to compete at the exact location where the player needs to parse both. The report’s “no overlap” claim is not established by the listed tests, which cover geometry but not legibility of these overlapping layers.

**Recommendation / acceptance condition:** define an explicit occlusion rule (cards may overlap portrait, but never name/stack, wager amount, or action badge) and assert it for hero-seat geometry at 320, 360, 390, and 430 px widths. If overlap is intentional, provide a visual state where the plate remains fully readable above or beside the cards.

### [Major] Desktop wide/compact rules are internally inconsistent at the breakpoint edge

**Affected scope:** `app/src/table-desktop.css` lines 2, 49–53, 55–80, and 104–114; `2026-11-19-desktop-emerald-review.md` “Resize regression”.

The desktop stylesheet uses the same wide-layout media query for `min-width: 761px` and for any fine pointer. It then adds a separate `max-width: 500px` fine-pointer mode that scales seats and the center to `.65`, while the action grid still depends on absolute positioning and fixed 34/52 px rows. The document claims native checks at 600, 760, 761, 900, and 1200 px, but does not state the pointer type, viewport height, zoom, or whether every conditional action state was exercised. A 600–760 px desktop window can therefore enter the “desktop” branch despite being materially narrower than the tested wide stage, and the 500 px compact branch is not covered by the listed checks.

**Recommendation / acceptance condition:** make the responsive contract explicit as a matrix of viewport width × height × pointer type × state (waiting, turn, raise controls, chat open, spectator). For each cell, assert no horizontal overflow, no clipped labels, no control intersection, and a minimum pointer target. Include at least 360×640, 500×640, 600×640, 760×640, 761×640, and 900×640 for fine-pointer desktop and portrait phone where applicable.

### [Major] CSS layering can silently undo the Emerald visual system

**Affected scope:** `app/src/table-desktop.css` lines 49–53 and `app/src/table-emerald-assets.css` lines 27–43.

The desktop file sets action buttons to a neutral grey treatment (`table-desktop.css:50–51`), while the shared Emerald asset file sets the same selectors to gold-edged, green/red state treatments (`table-emerald-assets.css:27–43`). The final appearance depends on import order and selector specificity rather than a documented ownership rule. This can produce a visually inconsistent table or regress when CSS import order changes. The target document says both palettes are shipped but does not identify which rule is authoritative.

**Recommendation / acceptance condition:** designate one stylesheet as the final theme layer and verify computed styles for fold, call/raise, all-in, disabled, focus, and quick-bet controls. Acceptance should compare computed background, border, focus outline, and disabled opacity—not merely DOM presence or a screenshot of one state.

### [Nit] Decorative removal is not paired with a contrast/texture fallback contract

**Affected scope:** `app/src/table-emerald-assets.css` lines 55–60; `app/src/table-desktop.css` lines 5–15 and 47–48.

Removing room-light/dust/floor and the squeeze image improves clarity, but the replacement is a large artwork layer with very faint stage marks and transparent controls. The screenshot shows several labels and chips directly on green felt. The document reports palette ratios, but those ratios do not cover text over the image at its brightest/darkest regions, transient action badges, card-squeeze controls, or focus states.

**Recommendation / acceptance condition:** sample contrast at the worst-case artwork regions for every essential label and interactive control, including focus and disabled states; require a local backing/outline when the ratio fails. Treat the supplied ratios as palette evidence only, not acceptance.

## Standard compliance gaps

### [Major] Alternatives are not evaluated

**Affected scope:** `docs/designs/2026-11-19-desktop-emerald-review.md` as a whole.

The document records an agreed implementation, but it does not contain the mandatory Alternatives Considered section required by the target standard. It does not explain why, for example, a bounded desktop card/plate treatment, a separate mobile spectator footer, a CSS-only table skin, or retaining the prior tablet breakpoint were rejected on complexity, performance, or scope grounds. “Optional mobile landscape is deferred” is a scope decision, not an alternatives evaluation.

**Recommendation:** add a short alternatives table with the rejected option, concrete trade-off, and reason it is out of scope; link any issue/discussion when attributing a rejection to a maintainer.

### [Major] Goals, non-goals, and success metrics are implicit rather than acceptance-ready

**Affected scope:** document sections “Agreed scope”, “Implementation”, “Verification”, and “Remaining review”.

The reader can infer intent, but cannot determine a pass/fail definition for “user visual approval”, “full squeeze interaction”, “desktop tournaments/multiple boards”, or “readability”. The document reports test counts and build success, yet explicitly says screenshots are not proof of every hand state and leaves several interaction rehearsals open.

**Recommendation:** add explicit goals/non-goals and measurable acceptance criteria: supported viewport matrix, no-overlap bounds, minimum text/control sizes, state coverage (waiting/turn/folded/all-in/winner/spectator), and required hardware/device reruns. Keep “tests passed” separate from “UX verified”.

### [Nit] Evidence provenance is incomplete for visual claims

**Affected scope:** “Local evidence” and “Readability audit” sections.

The report names transient screenshot paths and a results JSON, but does not map each visual conclusion to a viewport/state or record the CSS/import revision used. A fresh reviewer cannot reproduce which capture proves which claim, especially for the desktop artwork and the five frame states.

**Recommendation:** index each capture by viewport, pointer/orientation, state, and expected invariant; retain one representative capture for every high-risk layout state until approval.

## Overall assessment

The design is directionally clear and includes unusually candid verification limitations, but it is not yet specification-complete. The footer/action collision and hero-card occlusion are visible in the supplied capture, and the responsive/import-layer contracts need explicit acceptance tests before visual approval can be considered complete.

## Review status

- Completed: fresh-context document audit, feature-spec standard audit, four CSS files read, screenshot inspected.
- Not run: application tests, typecheck, build, native desktop/mobile reruns, computed-style inspection, or interaction rehearsal.
- Files actually read: `/Users/davidai/.codex/plugins/cache/egm/egm/0.1.1/agents/design_critic.md`, `/Users/davidai/.codex/plugins/cache/egm/egm/0.1.1/resources/document_standards/feature-spec-standard.md`, `/Users/davidai/ZCodeProject/DanGG/docs/designs/2026-11-19-desktop-emerald-review.md`, `/Users/davidai/ZCodeProject/DanGG/app/src/table-emerald-assets.css`, `/Users/davidai/ZCodeProject/DanGG/app/src/table-desktop.css`, `/Users/davidai/ZCodeProject/DanGG/app/src/table-phone-layout.css`, `/Users/davidai/ZCodeProject/DanGG/app/src/table-phone-look.css`, `/tmp/dangg-clarity-mobile.png`.

## Bounded follow-up verification

Reviewed `docs/designs/egm-table-resolution.md` and the remediation contract in the target document, then inspected `cash-390x844.png` and `tournament-320x700.png`. The earlier spectator-footer finding is resolved in the captures: status copy is no longer competing with the action buttons. The actual hero is the lower-left player in these active-hand captures, not the lower-right opponent in the original observer screenshot; the prior hero-specific claim is therefore withdrawn.

### [Major] Tournament hero cards are clipped by the viewport edge

**Affected scope:** `/Volumes/XS1000/Work/dangg-motion-review-20261118/egm-table/tournament-320x700.png`; active hero/card positioning at 320 px portrait width.

In the tournament capture, the lower-left hero hand extends past the left viewport edge: the left card is visibly cut off and the fan begins outside the table bounds. The hero name/stack and action controls remain readable, but the hand presentation is not fully visible at the smallest acceptance width. This is a visible remaining overlap/edge-clipping issue, not disproven by the successful status/button geometry checks.

**Recommendation / acceptance condition:** constrain the active hero card fan to the viewport/table safe bounds at 320×640 and 320×700 while preserving readable card indices; assert each rendered hero card’s bounding rectangle is within the viewport (or document an intentional, bounded crop with the visible rank/suit guaranteed).

### [Nit] Cash hero composition is readable but still visually dense

**Affected scope:** `/Volumes/XS1000/Work/dangg-motion-review-20261118/egm-table/cash-390x844.png` lower-left hero.

The cash capture keeps the hero hand, avatar, wager/stack, presets, slider, and bottom actions legible, so the original “identity text obscured” concern is resolved for this state. The cards still crowd the avatar/plate and sit close to the wager amount, leaving little separation at the lower table edge. Treat this as a polish risk rather than a release blocker unless additional narrow devices reproduce collision.

Follow-up status: spectator footer, desktop matrix margin, CSS ownership, cash/tournament automatic reveal, particles, timeout, drawer, and no-purchase checks are reported as resolved by the remediation contract. I did not rerun those checks; this pass was visual inspection only. Remaining critical visual issue observed: tournament hero-hand edge clipping at 320 px.
