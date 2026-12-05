# Observed 68-qualifier Go prize table

PLAYGG Android RO0.05 Go, 30 November2026, scheduled13:05 EET. The live
lobby locks68 paid places and a100 pool. Every promised place was directly
captured from the main tab's full prize section, including places10–13
omitted from its small sidebar. This is a promised ladder; completed source
wallet awards and final hand remain unobserved at this checkpoint.

Amounts are represented in whole Play Money units in DanGG, with10000 total:

| Place | Amount |
| --- | ---: |
| 1 | 1394 |
| 2 | 1083 |
| 3 | 862 |
| 4 | 687 |
| 5 | 547 |
| 6 | 436 |
| 7 | 347 |
| 8 | 276 |
| 9 | 220 |
| 10 | 175 |
| 11 | 150 |
| 12–13 | 129 each |
| 14–17 | 111 each |
| 18–21 | 95 each |
| 22–25 | 81 each |
| 26–33 | 70 each |
| 34–41 | 60 each |
| 42–68 | 51 each |

Source screenshots retained under the reference evidence directory:

- `mobile-go1305-prizes-lower1/screen.png`, SHA256
  `c62b67956d419fa4c63a0c48bbd724eddbd69eb8698e8375e2eb00db84693802`.
- `mobile-go1305-prizes-lower2/screen.png`, SHA256
  `8b891916e6dadae0635455a100645dd2a574247104bb86cb2d4ab6f9555d1004`.

The old fallback conserved the same pool but assigned different recipients'
amounts. The regression compares every place, not only the sum.

The bot mode `--field68` uses488 disposable paid entrants across eight
flights (65/65/65/65/57/57/57/57), producing68 table winners. SuperAdmin
configures10-chip entries and a10000 guarantee, so4880 contributed chips
plus5120 overlay fund this exact pool. This avoids scaling the source ladder
for the bot acceptance. Starting tournament stacks remain1000 per entrant.
The audit derives final ranking from saved hands and verifies every wallet
award, Flip Bonus, carried stack and tournament-chip balance.

For other pools the existing largest-remainder scaling policy applies; this
capture does not establish PLAYGG rounding there. Other unobserved field
sizes still use the existing fallback and are not certified as source parity.
