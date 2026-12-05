# Playable coverage between native Flip flights

A running Flip & Go event can legitimately wait between flights with no active table. The previous coverage predicate counted its `multi` bookkeeping stage as play, leaving no bot table until another flight or scheduled event started.

Coverage now checks actual rooms and unfinished Flip sessions. If a Flip is waiting and no room is playing, the scheduler starts one sponsored Battle Royale cover through the existing 18-player, 92+8 Play Money entry path. The native Flip flight/Go clocks and the canonical half-hour schedule remain unchanged. Future Flip flights remain available through their normal paid registration flow.

The scheduler also waits for startup room restoration. The paid restart regression caught an extra cover starting 154 ms before the existing Battle room restored. An unconditional running-Battle status shortcut was rejected because it could hide a missing table.

## Verification

- Runtime RED on parent `9cd6001282f69c110a36de623cfdd60d2a9d4676`: the paid first Flip flight finishes, but no Battle cover starts during the wait.
- Runtime RED at `a0dfd12`: after startup grace, a third cover starts before room restoration; two were expected.
- GREEN: 16 targeted tests pass, including the complete paid guest lifecycle and 1,700-chip payout conservation, paid waiting-Flip coverage, startup hold, registration funding, retry idempotency, payout/bounty/ticket recipient checks and restart retention.
- The new fixture settles actual paid Flip hands. It does not mark unplayed sessions finalized. It checks an occupied Battle table with a started hand before and after SIGTERM, exactly one Battle cover, 18 paid bots, 1,800 grants/buy-ins, retained Flip hands and unchanged calendar timestamps.

Local evidence: `/Volumes/XS1000/Work/dangg-playgg-reference/coverage-runtime-red/runtime-red.log`, `restoration-race.json` and `green-targeted.log`. These are local files, not public evidence URLs.

This change supplies scheduled Play Money availability. It does not certify native Battle rules, native payout selection, public production deployment or universal PLAYGG parity. Rollout requires exact-commit CI, review and the existing private-preview retention checks.
