# Beat the Bots

Open Tournaments → Beat the Bots from desktop or mobile with a player session. One player plays eight bots in a no-buy-in No-Limit Texas Hold’em freezeout. The top three are simulated payout positions. No wallet, cash prize or entry debit is involved. Once the player busts, bots finish automatically. The complete review unlocks only at the end. The latest game can be resumed for 24 hours after the last move, or until a new one starts.

## Bot profiles

Set DANGG_ACADEMY_FILE on the server to a trusted read-only Academy tournaments.json checkpoint to use the ongoing training league. The server pins the eight selected decision memories in SQLite at entry, so a newer checkpoint cannot affect the game. Keep the checkpoint outside the web root and replace it atomically. Without this setting the server trains the same 100 profiles in 100 deterministic simulated tournaments once per process on first use. Neither mode learns from human hands. The decision model uses simplified strength categories, observed preflop tendencies and tournament pressure. It is not a payout-equity solver.

## Optional delivery

Configure DANGG_REPORT_FROM with a verified sender and DANGG_REPORT_RESEND_KEY with a sending-only Resend credential in the server secret environment. Restart via the normal release process. Neither value belongs in frontend variables. If either is missing, the game and download remain available with email disabled. The local test suite injects a fake transport.

Players opt in separately for each tournament, verify their chosen address with a six-digit code and can cancel before the final action. Codes last ten minutes with five guesses. Requests are limited by session owner, address, network and process. Verification state is in memory. A restart requires a fresh code before entry. Use a single application process with the current SQLite deployment.

The final move and queued report commit together. The sender passes the verified address and a UTF-8 text attachment with every hole card, hand and decision to Resend. The game ID is the provider idempotency key. A queued job retries with backoff up to five normal attempts. Provider acceptance does not guarantee inbox receipt. Recipient and attachment are cleared upon acceptance or terminal failure. Expired games and queue records are swept hourly after 24 hours. Account deletion discards pending records. The SQLite database and backups contain private game data. Apply the site's retention and access controls.

## Checks

From app, run node --test server/academy.test.js server/bot-teaching.test.js server/hand-value.test.js, the TypeScript no-emit check and npm run build. In a disposable sandbox, test desktop entry, mobile reconnect, review selection and a full download. Use an intercepted transport to compare the decoded attachment with the download. For an approved live smoke test, verify a controlled mailbox, finish a tournament and check receipt, then repeat without consent and confirm no delivery.
