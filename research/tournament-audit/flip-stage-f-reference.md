# Observed Stage F hand — 30 November 2026

PLAYGG Android RO 0.05 Flip Stage F, 17:45 EET, table 8. Observed as an
unregistered spectator; no paid reference entry was submitted. The Mac client
was not opened. REA captures and the phone recording supply runtime evidence.

The initial eight-player deal shows all three cards face up before discard,
with no community board exposed. The following four-player deal repeats this.
This establishes spectator visibility, not participant discard controls or
animation timing parity. Tables tab populated with eleven selectable tables.

The four-player opening stacks, after adding posted blinds/antes back to the
visible balances, are 6,000, 14,000, 4,000 and 4,000. Kept cards in that order:
Ad7c, AsTd, 6s6h, JsTh. Boards: 2s9sQhQs3c and Kd7d9h2d8d.
The larger stack receives an 8,000 unmatched return. The next deal shows
10,000, 10,000 and 8,000 (including posted chips), with the fourth player gone.
The regression locks these observed totals. The table ultimately qualifies
Miko1826 with 28,000; intervening hands are recorded but not all transcribed.

External recording:
`/Users/davidai/Pictures/PhoneExplorer/Recordings/Recording-2026-11-30_15-46-07.mp4`
(stopped successfully, 38 extracted frames).

Evidence digests:

- Initial three-card spectator frame: `c2b32660e8f81cc02dfc8e1d93d1f01cadb300961062d28f28e946469ea181f7`.
- Following three-card deal: `fcee6c32347d860888a7c4a4340866f142b42440c325ed2d740e43e66b97ac6b`.
- Full two boards at 17:46:57: `3b4a0823adf6fe95d10fa52b615206ff32fd7c27c8682f02c4f79498205e06e8`.
- Awards animation at 17:47:00: `ae8f713766affb0af4c29044a5fb5bf838a429e17642d5efce7324f1fb17a9ac`.
- Next deal at 17:47:03: `ba1ccd6750ec7666d8245e94354ae4ecf9aecbd5d97499637027dfabb014ffa0`.
- Sole qualifier: `68b94a39145ce8d1aae1c7e0800287ba59209bf90f81eeeca1e3428d6f117501`.

Originals remain outside Git under the task's reference directory and
PhoneExplorer screenshot library. No proprietary implementation or artwork
is copied into DanGG. This hand adds evidence, not full format certification.

## Spectator selection

The final table-8 capture still shows Miko1826 and 28,000 while five other
tables remain. DanGG's browser regression reproduced a different behavior:
when a second flight appeared, the open spectator view changed its selected
table without a user action. Persist the initially opened session and use the
existing event-scoped session lookup for later polls. The browser check also
requires manual selection of the new flight to remain possible. This covers
selection continuity, not source table graphics or automatic Go transition.
