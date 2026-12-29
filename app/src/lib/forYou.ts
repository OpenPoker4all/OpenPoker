// The For You row on the desktop home shows live facts instead of slogans: the table you last
// sat at, when the next Daily Freebie opens, your Rewards progress and the next big event.
// These helpers are pure (time is passed in) so the labels can be tested.

const RECENT_KEY = 'op.recentTable';
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** A big event this close is shown before a sooner small one. */
const SERIES_WINDOW = DAY;

export type RecentTable = { id: string; at: number; owner?: number };

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function storage(): Store | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Remember the table the player just sat down at (not one they only watch), and whose seat it was. */
export function rememberRecentTable(id: string, owner?: number, now = Date.now(), store: Store | null = storage()): void {
  if (!store || !id) return;
  try {
    store.setItem(RECENT_KEY, JSON.stringify(owner === undefined ? { id, at: now } : { id, at: now, owner }));
  } catch {
    // Storage full or blocked: the card falls back to the busiest table.
  }
}

export function readRecentTable(store: Store | null = storage()): RecentTable | null {
  if (!store) return null;
  try {
    const v = JSON.parse(store.getItem(RECENT_KEY) || 'null');
    if (!(v && typeof v.id === 'string' && v.id && Number.isFinite(v.at))) return null;
    return Number.isInteger(v.owner) ? { id: v.id, at: v.at, owner: v.owner } : { id: v.id, at: v.at };
  } catch {
    return null;
  }
}

/** The signed-in player's own last seat. Another account on this browser gets nothing. */
export function readOwnRecentTable(owner: number | undefined, store: Store | null = storage()): RecentTable | null {
  const recent = readRecentTable(store);
  return owner !== undefined && recent?.owner === owner ? recent : null;
}

/** "just now", "12m ago", "3h ago", "2d ago". */
export function agoLabel(at: number, now: number): string {
  const ms = Math.max(0, now - at);
  if (ms < MINUTE) return 'just now';
  if (ms < HOUR) return `${Math.floor(ms / MINUTE)}m ago`;
  if (ms < DAY) return `${Math.floor(ms / HOUR)}h ago`;
  return `${Math.floor(ms / DAY)}d ago`;
}

/** The Daily Freebie resets with the server's UTC day. */
export function nextUtcMidnight(now: number): number {
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/** "2d 3h", "4h 44m", "12m"; under a minute rounds up to "1m". */
export function durationLabel(ms: number): string {
  const m = Math.max(1, Math.ceil(ms / MINUTE));
  const d = Math.floor(m / (24 * 60));
  const h = Math.floor((m % (24 * 60)) / 60);
  const min = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${min}m`;
  return `${min}m`;
}

export type SeriesEvent = {
  id: string; name: string; gtd: number; start_at: string; status: string;
  private?: boolean | number; enabled?: boolean | number; game?: string; chip_economy?: boolean | number;
};

/**
 * The event the Live Series card points at: a public Play Money event with a guarantee, open for
 * registration and still to start (Cash Chip events belong to their organiser).
 * The biggest guarantee starting within a day wins; with none that close, the soonest.
 * `guarantee` puts every event's guarantee in one unit before they are compared (legacy events
 * store cents, GG catalog events whole Play Money).
 */
export function pickLiveSeries<T extends SeriesEvent>(
  events: readonly T[], now: number, guarantee: (t: T) => number = (t) => Number(t.gtd) || 0,
): T | null {
  const open = events.filter((t) =>
    !t.private && !t.chip_economy && t.enabled !== false && t.enabled !== 0 && t.game !== 'battleroyale'
    && (Number(t.gtd) || 0) > 0 && t.status === 'registering' && Date.parse(t.start_at) > now);
  if (!open.length) return null;
  const soon = open.filter((t) => Date.parse(t.start_at) - now <= SERIES_WINDOW);
  const byStart = (a: T, b: T) => Date.parse(a.start_at) - Date.parse(b.start_at);
  if (soon.length) return [...soon].sort((a, b) => guarantee(b) - guarantee(a) || byStart(a, b))[0];
  return [...open].sort(byStart)[0];
}
