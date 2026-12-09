# Mobile advertisement and table review — 18 November 2026

## Scope and reference

Follow-up to the mobile Marketplace launch review. User requested an image advertisement from app startup and cash/tournament table presentation matching the supplied recordings and Paper review. Reviewed both Paper table sections, the saved recording frames, and the connected Samsung SM-S926B through PhoneExplorer. Opened a live tournament via its Tables tab as a spectator; no registration, deposit or wager. Phone evidence: `/Users/davidai/Pictures/PhoneExplorer/2026-11-18/PhoneExplorer-2026-11-18-03-05-01-780.png` (PhoneExplorer library).

## Implementation

- Static HTML boot frame and React loading state share the existing DanGG trophy/cards advertisement. Shows Cash Table, Tournaments and Spin & Go by DansiDanutz, with OpenPoker credit. Actual auth readiness replaces the old fixed 2.1-second delay. Accessible indeterminate progress; no new advertising service or dependency.
- Original portrait table SVG has a rounder shoulder, thinner dark rail and darker green felt. Exact matching mask preserves theme tint boundaries. Tournament default is charcoal; other selected themes remain selectable.
- Compact dark nameplates, cyan stacks, silver avatar edges, overlapping opponent card fans, and a green/red countdown under the active plate. Hero cards and mobile action controls retain their existing gameplay behavior.
- Default phone card faces use readable corner indices and a single large suit; other selected card decks retain their art. Centered two-line pot uses a yellow amount. Chat/reactions share a horizontal row.
- Tournament level, blinds, field and prize information is visible on the felt between decisions; it steps aside while the hero action controls are open. Blinds use tournament chip integers, not currency conversion.

## Verification

`tools/table-reference-browser-smoke.mjs` uses a disposable loopback sandbox. Five real WebSocket players and a sixth real browser player reach flop/turn using supported check/call actions. No synthetic game state or production URL is accepted. It waits for ResizeObserver measurements, visible board cards and finite animations before capture. Strict checks cover seat/card/action viewport boundaries, horizontal overflow, and tournament HUD overlap with board/action area. Both 390×844 and 320×700 pass; zero page errors. Six captures are in `/Volumes/XS1000/Work/dangg-table-reference-20261118-isolated/browser/`.

Authenticated startup advert was checked at both widths with a pending real `/api/me` response, then released into the populated lobby. Evidence: `/Volumes/XS1000/Work/loading-ad-visual/`. Existing mobile-launch smoke also passes 320/360/390/430, preserving Profile workspaces and transparent contributor listings. Full server suite: 1,382 passed, zero failures/skips; focused phone-layout checks passed after the final HUD visibility adjustment. TypeScript passes. Production build/source-notice verification is recorded in the task's final report.

## Isolation and release boundary

Another workflow switched the shared `~/ZCodeProject/DanGG` checkout to an unrelated branch during this task. Changes were preserved as a patch, applied with a three-way merge to an isolated SSD worktree based on `a2d9b3365e0c86769fcbbdedb6242e27fcc06161`, and only this task's exact patch/untracked files were removed from the shared checkout. Shared checkout was verified clean. Current source: `/Volumes/XS1000/ZCodeProject/DanGG-mobile-reference`, branch `feat/mobile-table-ad-review-20261118`. Existing node_modules are reused by symlink; no install. SSD build staging points to this worktree.

Local implementation only. This is not a claim of pixel identity across every GGPoker frame, an installed-device release certification, or production deployment. Uncovered states include all-in/showdown/reconnect visual sequences, nine-seat/Spin-specific visual comparisons, and iOS installation/safe-area behavior. Existing production release, publisher/paid-offer verification and rollback gates in the launch plan still apply.
