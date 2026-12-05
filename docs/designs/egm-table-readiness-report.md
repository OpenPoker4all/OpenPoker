# EGM implementation-readiness report

## Review scope and actual reads

- Read the EGM implementation-readiness instructions and implementation-readiness standard in full.
- Read the full target review: `docs/designs/2026-11-19-desktop-emerald-review.md`.
- Read the relevant current flow in `app/src/pages/TablePage.tsx`, including the automatic squeeze trigger, panel lifecycle, and reveal preference toggle (lines 1118–1151 and 1324–1332).
- Read the obsolete inspection/reveal sections of `app/tools/table-reference-browser-smoke.mjs` (lines 242–360 and 452–468).
- Read `app/tools/squeeze-3d-browser-smoke.mjs`, including its direct `createSqueezePanel` coverage and completion/fallback assertions.

## Status

Completed: fresh-context implementation-readiness audit and concrete adaptation guidance.

Not run: no code, harness, build, browser smoke, device, or CI command was run. This review was strictly read-only as requested.

## Findings

### [Major] Obsolete trigger makes the reference smoke non-actionable

**Affected scope:** `app/tools/table-reference-browser-smoke.mjs:243–272, 353–355, 458–465`; target review line 35 and line 51.

The harness queries, hit-tests, clicks, and later asserts `.inspect-cards`, but the current `TablePage` flow has no such element. A fresh run therefore fails before it can verify the revised frames or squeeze interaction. The current user-facing control is `.reveal-toggle` (`TablePage.tsx:1324`), but clicking it only changes `openpoker.revealAnimation`; it does not open a panel. The plan must explicitly remove every `.inspect-cards` operation and stop describing this as a manual inspection action.

### [Major] Replacement interaction is not specified at the state boundary

**Affected scope:** `app/src/pages/TablePage.tsx:1118–1151`; harness blocks listed above.

The current reveal is automatic: after the initial state is skipped, a *new* eligible preflop hand with complete hero cards sets `squeezing=true` (`TablePage.tsx:1119–1127`). For two-card Hold’em, the component then calls `squeezePluginApi.access(tableId)` and mounts the panel only when access is allowed (`1144–1148`); four-, five-, and six-card hands mount the free renderer directly (`1149`). The harness must drive or await a fresh hand/deal, not click a nonexistent trigger. It must also identify the expected hand type and configure the reveal preference/access fixture before that deal.

### [Major] Existing renderer assertions need a defined fixture split

**Affected scope:** `app/tools/table-reference-browser-smoke.mjs:242–272, 353–360`.

The old assertions assume every inspection opens a panel and that toggling local storage immediately switches the active renderer. In the current flow, `squeezeEnabled` is derived from the preference/access state, and disabling the preference only prevents the next automatic mount; it also closes an already-running panel (`TablePage.tsx:1326–1329`). The replacement must define one deterministic sequence: set `openpoker.revealAnimation` before entering/starting the next hand; verify no `.cardSqueeze` for disabled mode; enable it; advance to the next eligible hand; then assert `cardSqueeze[data-renderer]`. For denied/offline two-card access, assert the panel does not mount (the production code fails closed by clearing `squeezing`), rather than expecting a free fallback panel from the stale click path. Free 2D can still be covered deterministically with an Omaha/4+ card hand or the already-working direct `squeeze-3d-browser-smoke.mjs` fixture.

### [Major] Completion and timeout checks must wait on automatic close, not Escape

**Affected scope:** `app/tools/table-reference-browser-smoke.mjs:252–266, 356–357, 462–466`.

The old harness uses Escape or `.squeezeOpen` to close an inspection and then checks stale-trigger behavior. The current panel closes through its reveal completion callback (`createSqueezePanel(..., () => setSqueezing(false), ...)`) or when the hand/player becomes ineligible (`TablePage.tsx:1130–1132`). The adapted smoke needs to wait for `.cardSqueeze` to disappear after the panel’s normal completion, then assert the real hero hand is visible again; timeout/sit-out coverage should cause the hand to become ineligible and verify automatic disposal, with no `.inspect-cards` null assertion.

### [Nit] Target document should name the exact allowlist and assertions

**Affected scope:** target review line 35 and line 51.

The review correctly identifies the obsolete selector but leaves implementation choices to the harness author. To pass the implementation-readiness standard, the remaining-review item should name the only intended modified file (`app/tools/table-reference-browser-smoke.mjs`), the replacement trigger (fresh eligible preflop deal plus `.reveal-toggle` preference setup), and the required assertions: disabled preference produces no panel, eligible automatic reveal mounts the expected renderer, normal completion restores `.seat.me .cards`, and ineligible/timeout cleanup removes the panel without stale UI.

## Smallest recommended adaptation

Modify only `app/tools/table-reference-browser-smoke.mjs`. Preserve the existing direct renderer and pixel tests. Replace each `.inspect-cards` click/visibility block with a helper that (1) sets the preference before a fresh hand, (2) drives the disposable sandbox to the next eligible preflop hand, and (3) waits for `.cardSqueeze` or its intentional absence. Keep the existing `.cardSqueeze` renderer, geometry, particle, completion, and no-purchase assertions after that helper. Do not add a new production trigger or alter `TablePage.tsx` merely to satisfy the obsolete harness.
