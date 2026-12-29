// Sunday Crown on the network lobby: which edition to show, and how to describe it.
// Pure helpers (time is passed in) so the labels can be tested without a browser.

export type NetworkCrown = {
  readonly id: string;
  readonly name: string;
  readonly status: 'registering' | 'running';
  readonly startAt: string;
  readonly entrants: number;
  readonly maxPlayers: number;
  readonly clubInvite: string;
  /** Present for a signed-in viewer: whether they already hold a seat. */
  readonly registered?: boolean;
  readonly club: { readonly ownerId: number; readonly ownerNick: string; readonly slug: string; readonly name: string; readonly url: string };
};

/** Fired after the player registers for or leaves a tournament, so open spotlights refresh. */
export const ENTRIES_CHANGED_EVENT = 'openplayers:tournament-entries';

export function announceEntriesChanged(target: EventTarget = window): void {
  target.dispatchEvent(new Event(ENTRIES_CHANGED_EVENT));
}

const LINKED_TOURNAMENT_PARAMS = ['id', 'invite'] as const;

/** The tournament a route links to, if any. */
export function linkedTournamentId(route: string): string | null {
  return new URLSearchParams(route.split('?')[1] || '').get('id');
}

/** The same route without a linked tournament, so following that link again reopens its lobby. */
export function routeWithoutTournament(route: string): string {
  const [path, query = ''] = route.split('?');
  const params = new URLSearchParams(query);
  LINKED_TOURNAMENT_PARAMS.forEach((key) => params.delete(key));
  const rest = params.toString();
  return rest ? `${path}?${rest}` : path;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** The next edition still open for registration, otherwise one in play that the player entered.
 *  Sunday Crown is private with no late registration, so outsiders can neither watch nor join it. */
export function pickNetworkCrown(editions: readonly NetworkCrown[], now: number): NetworkCrown | null {
  const open = editions
    .filter((e) => e.status === 'registering' && Date.parse(e.startAt) > now)
    .sort((a, b) => Date.parse(a.startAt) - Date.parse(b.startAt));
  return open[0] ?? editions.find((e) => e.status === 'running' && e.registered) ?? null;
}

/** "2d 16h", "3h 12m", "13m"; under a minute rounds up to "1m"; zero or less is "now". */
export function crownCountdownLabel(ms: number): string {
  if (!(ms > 0)) return 'now';
  if (ms >= DAY) return `${Math.floor(ms / DAY)}d ${Math.floor((ms % DAY) / HOUR)}h`;
  if (ms >= HOUR) return `${Math.floor(ms / HOUR)}h ${Math.floor((ms % HOUR) / MINUTE)}m`;
  return `${Math.max(1, Math.ceil(ms / MINUTE))}m`;
}

export function crownSeatsLabel(entrants: number, max: number): string {
  if (entrants <= 0) return `Be the first to register · ${max} seats`;
  if (entrants >= max) return `Full · ${max} of ${max} registered`;
  return `${entrants} of ${max} registered`;
}

/** The same invitation route the Club website uses. */
export function crownTournamentPath(edition: Pick<NetworkCrown, 'id' | 'clubInvite'>): string {
  return '/tournaments?' + new URLSearchParams({ id: edition.id, invite: edition.clubInvite }).toString();
}

/** "Sun 20 Dec · 20:00" in Bucharest time, the series' official clock. */
export function crownStartLabel(startAt: string): string {
  const date = new Date(startAt);
  if (!Number.isFinite(date.getTime())) return 'To be confirmed';
  const day = date.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Bucharest' });
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Bucharest' });
  return `${day.replace(',', '')} · ${time} Bucharest`;
}
