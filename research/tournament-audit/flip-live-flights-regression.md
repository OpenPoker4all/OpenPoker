# Live preview Flip flight replay

Saved DanGG Play Money bot event started 30 November 2026 at 16:48 EET.
This is regression evidence from DanGG, not additional PLAYGG reference footage.
The committed fixture contains only card/stack data and sequential anonymous
player IDs from the two completed flights. It contains no credentials or names.

Five saved rounds cover 12,000 purchased tournament chips, 6,000 bonus chips,
and two qualifying stacks of 6,000 and 12,000. An independent five-card
combination evaluator, bonus calculation and layered pot calculation verify
each board recipient, return and carry-forward stack. A second test calls the
current production Flip resolver and bonus calculator against those verified
expectations. Corruption cases confirm a wrong recipient or changed amount
fails verification. The normal server test glob runs these tests in CI.

Limit: no Go hands, wallet prize settlement or odd tied remainder occurs in
this fixture. Existing source reference and accounting tests remain necessary;
this replay does not certify complete Flip & Go parity.

## Bounded audit read recovery

Hosted PR158 run46447350262 failed on an ECONNRESET during the 68-field
GET polling phase after17 saved Go hands. No payout assertion failed. The
cause of the transport reset is not established. The auditor now repeats only GET
reads once on ECONNRESET and records the retry count. A second reset, other
exception or HTTP failure remains visible. Entry/payment POSTs are unchanged.
Recovery/error-bound tests pass; a fresh local full68-field run passed with
488 entries,184 Flip rounds,46 Go hands and all68 wallet credits, using zero
retries. This does not reproduce or establish the transport reset's cause.
