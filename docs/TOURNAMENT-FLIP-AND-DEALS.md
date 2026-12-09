# Flip & Go and ICM deals

OpenPlayers plays each Flip table down to **one winner**. The reference client says
one; the public rules say two. One is consistent with advancing a table winner.
Every hand risks the whole stack, including when stacks differ. Three cards are
face up; the player burns one within eight seconds or the third is burned.
Burn choices stay private until all choices are locked or time expires. Once
play starts, late entrants need space on a contested flight. No solo flight
opens for a late entry. Two boards split the pots using the table's usual side-pot and odd-chip rules.

FLIP_STAGES selects 1–8 qualifying rounds (default 1). OpenPlayers bundles those
rounds into one registration and plays them consecutively. This is not an
hourly A–H flight scheduler or a multiple-buy-in/Flip Bonus offer. The same
account can win more than one round: its chips add together before the first
ordinary Hold'em hand. Qualifiers share the event pool on the usual harmonic
curve, with a one-chip minimum when the pool covers the field. Free events
without a pool award no money. At the Go transition, Play Money entrants who
won no Flip round receive a zero-prize receipt. As in other tournaments, an
event cancellation refunds entries that have not received a positive payout.

Between settled hands, a remaining player can propose a deal when the field
has 2–4 players, all human. Satellite tickets are not cash prizes. Configure
ICM_MAX_PLAYERS (2–8), ICM_TIMEOUT_MS (default 30000) and ICM_RESERVE_PERCENT
(default 5). Each player sees their own whole-chip Malmuth–Harville equity on
the unpaid places after reserving the title prize from first place alone.
The reserve cannot take first below second; flat prizes have no title reserve. Everyone, including the
proposer, must accept the same offer. A decline or timeout resumes play and starts a one-minute room-wide cooldown.

The snapshot records the offer, votes and deadline. Unanimity is checkpointed
before any credit. If the process stops during payment, the recovering room
replays each credit with the same wallet reference before dealing again.
The champion receives the reserve; earlier finish payouts remain untouched.
