# Optional exact Go prize tables

SuperAdmin can attach exact prize tables while creating a public Play Money Flip & Go event. Each profile specifies one qualifier count and one whole-chip pool, with contiguous place bands covering every qualifier. Awards must be positive safe integers and sum exactly to that pool. At most 32 profiles / 2,000 bands are accepted.

This capability follows the observed client use of supplied prize bands. It does not recover an unknown native payout generator. Existing observed tables and default scheduling remain unchanged. A profile applies only to its exact actual Go field/pool; other combinations use the existing schedule. Events that skip Flip retain their existing contract.

Creation is atomic with its initial configuration. `/api/admin/tournaments/:id/go-prize-tables` supports authenticated GET and management-authorized PUT of `go_prize_tables` (version 1 specification or null). Revisions remain in `flip_go_prize_tables` and are audited. Editing locks at the first paid booking, including after refund or registration removal, or at tournament start. Generic event edits cannot rewrite configured terms; cancellation/refunds remain available. Historical identifiers cannot be reused through the preset.

At Go formation the selected award vector and its revision are locked into the room snapshot. Every saved Go hand retains the award vector. A restart honours that locked vector rather than recalculating it from a new configuration.

## Verification

- Unit and HTTP checks cover invalid sums, gaps, ambiguous profiles, safe integers, exact selection, atomic rollback, permissions, revisions, booking/refund locks, generic-edit bypass prevention and snapshot recovery.
- `node research/tournament-audit/flip-live.mjs <output> --configured-prizes` drives 12 paid bots through actual Flip and Go, checks carry stacks and every saved award against the configured 700/500 vector, and reconciles every wallet receipt to the 1,200-chip pool.
- `--configured-prizes --deal --restart` also exercises an accepted deal and restart without duplicate credit. Deal awards follow the accepted deal rather than the original place ladder.

No existing live event or financial configuration is modified by this feature or its disposable tests.
