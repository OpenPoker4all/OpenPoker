// When a registered player can be sent to a tournament table. The server seats nobody before the
// scheduled start (POST /api/tournaments/:id/play answers 409), so the lobby must not offer a
// table button that can only fail.

const SHORT_DECK_BOUNTY_MIN_ENTRIES = 3;

type SeatEvent = { status: string; start_at: string; ruleset?: string | null; entrants?: number };

export function tableOpensFor(t: SeatEvent, now = Date.now()): boolean {
  if (t.status === 'running') return true;
  if (t.status !== 'registering') return false;
  if (Date.parse(t.start_at) > now) return false;
  if (t.ruleset === 'play_short_deck_pko') return (t.entrants ?? 0) >= SHORT_DECK_BOUNTY_MIN_ENTRIES;
  return true;
}
