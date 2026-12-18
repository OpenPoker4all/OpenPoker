/** "6-max · 5% rake, cap 300"; tables without rake data show only their size. */
export function tableRakeLabel(seats: number, percent?: number | null, cap?: number | null): string {
  const size = `${seats}-max`;
  if (percent === undefined || percent === null || !Number.isFinite(Number(percent))) return size;
  if (Number(percent) <= 0) return `${size} · No rake`;
  return `${size} · ${percent}% rake${Number(cap) > 0 ? `, cap ${cap}` : ''}`;
}
