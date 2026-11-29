Tournament flights default to six seats. When creating a hosted or admin event,
set `table_size` to 6, 8 or 9. The event registration limit remains 144.
Registration order determines admission if a legacy field exceeds capacity.
At the scheduled start, the server shuffles admitted registrants and draws open
seats using crypto randomness. Late registrants draw an open seat at the
shortest flight. Balancing starts at a difference of two players and prefers
a seat at a similar distance from the big blind.

With multiple tables and exactly one more player than paid places (including
satellite tickets), the tables finish their current hands, then each plays
one hand per round. A table may not deal ahead. A round's busts are ranked
together: the larger stack at the start of the hand finishes higher. For
equal stacks the seat closer clockwise after its button ranks higher;
remaining ties use flight index and player ID. Places receive their ordinary
payouts. A player who forfeits during an unfinished round takes the lowest
open place immediately. The remaining flights finish that round and rank its
busts together before independent dealing resumes. Leaving after busting does
not count as a forfeit: the player keeps their place in the round’s bust order.

On restart, the normal room snapshot restores the drawn seats. If shutdown
voided a live hand in a synchronized round, that flight replays from its pre-deal button position while
flights that finished wait; their completed results still count.
