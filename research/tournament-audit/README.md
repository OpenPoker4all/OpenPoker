# Local tournament audit

The current sourced PLAYGG inventory is [playgg-tournament-inventory.md](playgg-tournament-inventory.md), with its reproducible SQL dump beside it. It has 24 format/dimension rows and explicit implementation, replay, admin and native-parity gates. The original `catalog.sql` below remains historical research; its proposed slots do not certify or enable a schedule.

Rebuild the catalog with `sqlite3 catalog.sqlite < catalog.sql` in an empty directory. The format table separates game rules, entry rules, qualifiers, access, and speed; the listings table tracks branded products that can combine those dimensions. The source URL is retained per row. The 48 proposed UTC slots are disabled. A passing Hold'em freezeout does not qualify a target-stack satellite or a multi-stage event to run.

Run `node research/tournament-audit/play-to-finish.mjs holdem` from the repository root. Replace holdem with omaha, shortdeck, or satellite. Set REPLAY_PATH to save the observed states and payout ledger. Each run starts an isolated real server, creates ten funded test accounts, registers them via HTTP and plays the game over WebSockets. All-in decisions keep the runs short. The single-ticket fixture checks ticket balances for all ten accounts; it does not emulate GGPoker's target-stack satellite.

Audit queries:

    SELECT event,winner,hands,prizes FROM runs;
    SELECT event,player,kind,currency,SUM(amount) FROM wallet_entries GROUP BY event,player,kind,currency;
    SELECT start_utc,format,enabled FROM proposed_slots ORDER BY slot;
    SELECT name,dimension,source,verification FROM formats ORDER BY dimension,name;

These runs cover selected paths. Before enabling a format, verify its documented entry/re-entry cutoff, stage transitions, chip source (entries, guarantee overlay, or promotion), split and side pots, fee, bounty or ticket rules, restart recovery, and duplicate-payment behavior. Fixed-field games need a registration window before the first deal. Existing hand records without a tournament identifier cannot safely be joined to private events by matching a table-name prefix.

### Stage and wallet fixtures

The following scripts run against throwaway SQLite wallets. Passing them is necessary but insufficient to enable a live tournament slot:

- `node research/tournament-audit/flip-bots.mjs /tmp/flip.json` — Twelve entries feed two qualifier flights. Timed discards keep pairs or drop the lowest card. Every side pot is split across two Hold’em boards, ties advance to another deal until one qualifier remains per flight, and the two qualifiers play Go to a single surviving stack. The configured placement prizes come from paid entries, never from a hand pot.
- `node research/tournament-audit/battle-bots.mjs /tmp/battle.json` and the same command with `--timeout` — Eighteen entries, nine finalists. The second invocation forces the survivor cutoff: the top eight wait and the remaining players contest one seat. Eight final-table knockout envelopes, three places and fees sum to the entries. The finite envelope values are local Play Money fixtures, not operator jackpot odds. Fast-fold migration and a real ten-minute deadline are not exercised by these traces.
- `node research/tournament-audit/target-bots.mjs /tmp/targets.json` — Six bot accounts. Every hand reconciles issued chips against live stacks, withdrawn target stacks and any undistributable remainder. Ticket credits are retried and reconciled against actual SQLite entries.

Reference rules: [Flip Stage](https://help.ggpoker.com/article/Flip-Stage---Frequently-Asked-Questions), [Mystery Battle Royale](https://help.ggpoker.com/article/Mystery-Battle-Royale---Frequently-Asked-Questions), [Target Stack](https://ggpoker.com/tournament-types/). The normal public registration path, participant choices, table transfers, process restart, hand history and entry/award reconciliation require independent acceptance before enabling a format in the daily rotation.

For multi-stack and repeat-flight verification, run `node research/tournament-audit/flip-multiflight-live.mjs /tmp/flip-multiflight.json`. The fixture buys 1–5 stacks through the registration API, advances only the disposable tournament clock, and makes earlier qualifiers play each other again. It verifies every entry and placement against the PLAY wallet, each flight’s initial chips, the combined stacks at the first Go hand, and the winner’s stack at the last hand. The fixture charges 100 + 10 per stack; 1,000 tournament chips per stack do not enter the wallet prize pool. DanGG pays every Go qualifier using its Play Money payout table.

### November 29 scheduled rotation replay

From `app`, run `node --test server/rotation-*.test.js`. The normal **Server tests** CI job runs these tests on pull requests and pushes to private main.

The bot-only fixture at `app/server/fixtures/rotation-20261129.json` is a fixed capture from private commit `8a2987bce9d7bf3c600dfc35a7960cf149b9b2cc`. It includes the original hand order, dealt cards, per-player contributions and stacks, Flip round inputs, envelope draws, and event receipts. It contains no customer accounts or wallet database. Keep the verified outcomes fixed when changing game rules; investigate a mismatch before replacing a fixture.

| Scheduled event | Saved hands | Settlement |
| --- | ---: | --- |
| Flip & Go 997761 | 17 | 12,000 tournament chips; 720 and 480 PLAY |
| Mystery Battle Royale 997762 | 101 | 18,000 tournament chips; 900 PLAY in placements, 756 in eight envelopes, 144 in fees |
| Target-stack satellite 997763 | 5 | Three tickets at 1,800 chips; 600 unassigned when no eligible player remained |

The replay checks settlement deterministically, without waiting for the scheduled start times. Scheduling and bot decisions are exercised by the separate live tournament tests.

The separate seven-player satellite capture from the PR #124 sandbox is in
`app/server/fixtures/satellite-paid-guest.json`. Its slot ID is reused by the
six-bot rotation in a different database. The ten saved hands preserve stacks,
contributions, wins and qualifications, but omit hole cards, so this replay
checks settlement and receipts rather than independently ranking showdowns.
CI also runs `scheduled-satellite-live.mjs` against a fresh server to check
the actual unpaid rejection, paid late registration and subsequent deal.


For atomic multi-flight registration, run `node research/tournament-audit/flip-multiflight-live.mjs receipt.json --batch`. The same two earlier qualifiers purchase three stacks in each of two future flights; all resulting stacks combine into their two Go seats, which play to completion. Forty-five paid stacks cost4,950 PLAY:4,500 in prizes and450 in fees. `app/tools/flip-entry-browser-smoke.mjs` exercises all-eight-flight purchase/refund at390/320/1280px, with no dollar signs in Play Money amounts.

Short payout replays in `flip-live.mjs` preload `audit-clock.cjs` in the fixture and its isolated server. The clock advances normally but begins at minute05, keeping the real :55 five-minute break from tripping the90-second stall watchdog. Child processes inherit the same offset, including restart tests. Production clocks, break behavior and watchdog thresholds are unchanged. Break timing itself remains covered by `flip-go-break.test.js` and the private staging break acceptance evidence. Failed payout replays now save the room checkpoint and hand metadata for diagnosis.
