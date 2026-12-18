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

/** The rake quote a table link carries (from quotedRakeQuery), or null when there is none or it cannot be read. */
export function quotedRakeFrom(query: URLSearchParams): { percent: number; cap: number } | null {
  if (!query.has('rake')) return null;
  const percent = Number(query.get('rake')), cap = Number(query.get('cap') || 0);
  return Number.isFinite(percent) && Number.isFinite(cap) ? { percent, cap } : null;
}
