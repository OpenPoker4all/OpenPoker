# Always-available Play Money tournaments

With `GGPOKER_SHOWCASE_TOURNAMENTS=1`, the standard Hold'em, Omaha and Short Deck
keeper supplies bot-filled running events and a late-registration entry point.
Future scheduled starts align to the next :00 or :30 boundary. Replacement
coverage may start immediately when an earlier event finishes; that does not
extend a finished game or change a specialised format's registration rules.

A lobby request repairs missing running/late-registration coverage before
returning, including before the periodic scheduler's next tick. Old empty rows
older than 90 minutes do not count as active coverage or appear as Live cards.
They retain their actual status and detail records: no final result is invented.
Closed in-memory rooms can be released, but completed tournament, entry, award
and saved-hand records are no longer deleted after three hours. Overlapping
bot games are never force-completed to satisfy an active-game count limit;
each keeps playing through its actual final hand.

Verification includes arbitrary-tick half-hour alignment, replacement of old
empty rows, immediate coverage with a deliberately delayed scheduler, renewed
late registration while another event runs, real bot seats and human late entry,
and completed-detail retention after the former deletion window.

The 1 December public incident also exposed an independently installed
entry-receipt migration freeze. After a verified snapshot and zero-active-entry
recheck, the operator completed that empty migration without reconstructing old
transactions. A public guest then late-registered, played 43 saved hands and
finished second. Its entry-to-award receipt was linked and chips conserved:
10,000 starting minus 33,850 bet plus 23,850 won equals zero at elimination.
That freeroll had zero guarantee, so its zero payout was expected.

These are configured standard Play Money games. This availability change does
not certify full PLAYGG parity, publish private experimental formats, or alter
Flip & Go, Mystery Battle Royale or target-stack rules.

## Late-entry chip conservation

A public guest run (`showcase-sd-162`) exposed a separate seating defect: the
legacy allocator counted humans but ignored bot competitors, and replaced a bot
carrying 34,000 chips with the guest's fresh 10,000. The final stack was 96,000
instead of the 130,000 chips admitted by thirteen entries. The original failed
run remains available for audit.

Registered entrants now count every seated competitor for capacity and flight
selection. They open an additional flight when needed, and admission at capacity
fails without evicting any existing stack. The registered-seat recovery path uses
the same preservation rule. Regression checks cover the accumulated 34,000-chip
bot, a thirteen-player 130,000-chip late entry, capacity refusal, recovery seating,
and pre-start human registration alongside the twelve promised bot entrants.
