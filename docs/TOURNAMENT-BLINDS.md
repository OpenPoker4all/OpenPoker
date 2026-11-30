# Tournament blind structures

The numeric `blind_speed` field still specifies minutes per level. OpenPlayers uses
the following defaults; these are local structures, not official GGPoker rows.

| Minutes | Structure | Approximate starting depth |
| --- | --- | --- |
| 1–3 | Hyper | 50 BB |
| 4–6 | Turbo | 75 BB |
| 7+ | Regular | 100 BB |

The starting stack is the event's configured chip amount. The server derives
the opening blinds from it, then scales a named ladder into higher chip
denominations, up to level 100. Showcase tournaments retain a 50 BB opening
depth. Spin uses its separate structure.

Level 1 has no ante. From level 2 the BB posts the live blind first, followed
by up to one additional BB as dead money. Everyone contesting the main pot can
win the ante. It contributes neither to the price to call nor to side-pot
eligibility.

The private creation and admin tournament APIs accept whole-minute
`break_every_min` and `break_len_min` fields. The default cycle is 60 minutes
including a 5-minute break: a 14:10 start means all flights stop new deals at
15:05 and resume at 15:10. A hand already underway can finish. Level time
excludes the scheduled window; late registration still closes by wall time.
Use zero for either field to disable breaks. Showcase events default to no
breaks. For example, 30 and 3 schedule 27 minutes of play and 3 minutes off.
