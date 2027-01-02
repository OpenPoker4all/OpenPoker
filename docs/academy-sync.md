# Beat the Bots training updates

Run on the trusted trainer host every five minutes using its scheduler and existing SSH access. The destination must already have the initial operator-installed roster at /data/academy-profiles.json and DANGG_ACADEMY_FILE set to that path.

    node tools/academy-sync.mjs /path/to/tournaments.json SSH_ALIAS APP_DIRECTORY staging

Use production for the last argument after rehearsal. APP_DIRECTORY is relative to the SSH user's home. Use a stable copy of the publisher and its server imports. Stop the scheduled job to freeze the current checkpoint. Failed, stale or older uploads leave the previous checkpoint in place. A maintenance lock conflict retries at the next scheduled run. Check the scheduler exit status and the snapshot timestamp under Beat the Bots. After 15 minutes the page flags delayed updates.

Only self-play trains the bots. New games sample the latest strategies and each game retains its own eight policies. Benchmark gains are original minus trained mean place in a 100-player field. Each bot repeats its own fixed set of 128 matched trials. The approximate margin uses 1.96 times the standard error of paired differences. These are repeated benchmark estimates, not predictions of performance against humans. The trainer keeps the first result and up to 168 recent measurements per bot. The leaderboard uses the last round finished by every bot.
