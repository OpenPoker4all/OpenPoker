# EGM codebase report — desktop Emerald review

## Scope read

Audited the review document and the current implementation in `app/src/main.tsx`, `app/src/table-desktop.css`, `app/src/table-emerald-assets.css`, `app/src/table-phone-layout.css`, `app/src/table-phone-look.css`, `app/src/game/tableStage.ts`, and `app/src/components/table/useTableStage.ts`. I also checked the related `TablePage.tsx` call site, `App.tsx` rotation guard, `phone-landscape.css`, and the focused table/orientation tests because those are direct callers or cascade dependencies.

## Findings

### 🟡 Major — compact desktop seats can clip at the viewport edge

Affected scope: `app/src/table-desktop.css` (`.seat { width: 112px }`) and `app/src/game/tableStage.ts` (`WIDE` edge spots at x=1/99), exercised by the desktop branch in `stageMode()` and `useTableStage()`.

The new desktop path deliberately keeps a wide stage below the old portrait breakpoint. At a 600px desktop window, the Emerald stage is approximately 528px wide and the left/right seats are centred at 1%/99% of that stage, while each seat is fixed at 112px. The outer half of each widget therefore extends beyond the stage and, at the measured stage offset, beyond the viewport. The same clipping is more pronounced at 360px. The review document calls these windows “compact widgets” and says the 600px check confirmed the wide stage, but it does not record the edge clipping or define an acceptance rule for it. Either the report should call this an accepted density limit, or the implementation needs a compact-seat/spot rule; that is a design decision currently left to the implementer.

### 🟡 Major — resize behavior is tested mathematically, not through the live observer/cascade

Affected scope: `app/src/components/table/useTableStage.ts`, `app/src/main.tsx`, `app/src/table-desktop.css`.

The hook now derives desktop mode from `window.ggDesktop` or `(hover: hover) and (pointer: fine)`, observes the table, top bar, and action bar with `ResizeObserver`, and passes the Emerald ratio only when `roomBg === 'featured'`. The focused tests cover pure `stageMode()`/`stageBox()` values but do not mount the hook or exercise a `ResizeObserver` callback while the action bar changes, nor do they verify the final CSS cascade at 360/600/760/761px. The review’s native checks are useful evidence, but they are not reproducible in the repository test plan and leave the most regression-prone integration path unguarded.

### 🟡 Major — documentation does not satisfy zero-decision implementation readiness

Affected scope: `docs/designs/2026-11-19-desktop-emerald-review.md`.

The document is a review log, not an implementation plan: it gives no exact create/modify/delete allowlist, no per-file actionable steps, and no specific happy-path/edge-case test cases for the desktop geometry, resize observer, typography, or overlays. It also reports the obsolete `.inspect-cards` smoke selector as remaining work without naming the current replacement selector/flow or the exact test file to update. Under the supplied implementation-readiness standard, a fresh implementer would still need to choose those details.

### 🟢 Nit — import placement is misleading

Affected scope: `app/src/main.tsx`.

`table-emerald-assets.css` is imported after the `createRoot(...).render(...)` statement. ES module imports are hoisted, so this is not a runtime ordering bug, but it makes the intended CSS load order harder to audit and should be grouped with the other stylesheet imports if this file is touched again.

## Checks actually run

Ran:

```text
node --test app/server/table-stage.test.js app/server/phone-layout.test.js app/server/table-phone-look.test.js
```

Result: 56 passed, 0 failed.

The tests validate pure geometry, CSS-text invariants, portrait layout, Emerald ratio preservation, and desktop mode selection. I did not run the full application suite, TypeScript, Vite build, native desktop app, browser screenshots, physical-device rotation checks, or the disposable WebGL smoke; those are reported in the review document but were not independently reproduced in this read-only audit.
