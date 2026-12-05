# Native two-board hold — 1 December 2026

PLAYGG RO, Samsung SM-S926B, spectator only, Stage H table 1 at 04:00 EET.
Periodic full-resolution screenshots from the recording establish wall-clock
times independently of the shorter encoded video duration:

| Observed state | EET |
| --- | --- |
| Last three-card discard frame | 04:00:46.26 |
| First all-in frame, no community cards | 04:00:49.819 |
| First board turn visible | 04:00:58.27 |
| First board complete | 04:01:02.36 |
| Second board turn visible | 04:01:06.28 |
| Second board complete, awards starting | 04:01:10.09 |
| Four survivors, awards complete | 04:01:22.70 |
| Next three-card deal with later straight bonus | 04:01:27.700 |

The first-all-in to next-deal frames span 37.881 seconds. Sampling intervals
of roughly 2–5 seconds bound transitions; they do not establish millisecond
animation thresholds. The new two-board default is approximately 38 seconds,
replacing 18. Existing persisted deadlines retain their original times, and
explicit sandbox timing overrides remain available. Single-board timing remains
at the previous 18 seconds pending a separately measured native sample.

The existing client reveal sequence scales to the persisted hold. Its exact
street/award thresholds are still approximate and require further comparison.
This correction establishes a longer readable hand interval, not exact animation
parity. No chip, prize, discard or bonus rule changes.

The timing regression settles a two-board hand with a fake clock, reloads just
before the persisted opening deadline, rejects premature qualification, then
releases the sole qualifier with all 3,000 chips exactly at that deadline.
Existing explicit-override, blind-level, hidden-next-hand and pot tests also pass.

Private evidence: cycle0405-h-recording.json and
cycle0405-h-wallclock-timing.json. First all-in screenshot:
PhoneExplorer-2026-12-01-04-00-49-819.png; next deal:
PhoneExplorer-2026-12-01-04-01-27-700.png.
REA opening evidence:
ev_4a106c08fee15f5f9925f2c2f461ad3e46272197e1a31bbea0e25b22b4aa5125.
