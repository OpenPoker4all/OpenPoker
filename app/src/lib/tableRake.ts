/** "6-max · 5% rake, cap 300"; tables without rake data show only their size. */
export function tableRakeLabel(seats: number, percent?: number | null, cap?: number | null): string {
  const size = `${seats}-max`;
  if (percent === undefined || percent === null || !Number.isFinite(Number(percent))) return size;
  if (Number(percent) <= 0) return `${size} · No rake`;
  return `${size} · ${percent}% rake${Number(cap) > 0 ? `, cap ${cap}` : ''}`;
}

/** The rake a Club card showed, as query text for its table link ("?rake=3&cap=200"); '' when it showed none. */
export function quotedRakeQuery(percent?: number | null, cap?: number | null): string {
  if (percent === undefined || percent === null || !Number.isFinite(Number(percent))) return '';
  return `?rake=${Number(percent)}&cap=${Number(cap) > 0 ? Number(cap) : 0}`;
}

export type RakeQuote = { percent: number; cap: number; from?: 'table' };
/** Why the server held back a seat, and the live terms (percent, cap) that reason describes. */
export type RakeNotice = { text: string; percent: number; cap: number };

/**
 * The rake quote a table link carries (from quotedRakeQuery), or null when there is none or it
 * cannot be read. A blank rake is unreadable, not "no rake"; an explicit rake=0 is a quote.
 */
export function quotedRakeFrom(query: URLSearchParams): RakeQuote | null {
  const raw = query.get('rake');
  if (raw === null || raw.trim() === '') return null;
  const percent = Number(raw), cap = Number(query.get('cap') || 0);
  return Number.isFinite(percent) && Number.isFinite(cap) ? { percent, cap } : null;
}

/** The notice while it still describes the live table; null once a replaced table changed the terms. */
export function currentRakeNotice(
  notice: RakeNotice | null, live?: { rakePercent?: number | null; rakeCap?: number | null } | null,
): RakeNotice | null {
  if (!notice) return null;
  if (live?.rakePercent === undefined || live.rakePercent === null) return notice;
  return Number(live.rakePercent) === notice.percent && (Number(live.rakeCap) || 0) === notice.cap ? notice : null;
}

/**
 * The terms a seat request carries, so the server never seats a player above them: the notice the
 * player was shown, otherwise the Club card's quote, otherwise none.
 */
export function shownRakeTerms(notice: RakeNotice | null, quote: RakeQuote | null): RakeQuote | null {
  return notice ? { percent: notice.percent, cap: notice.cap, from: 'table' } : quote;
}
