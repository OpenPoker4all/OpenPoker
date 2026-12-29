/** With fewer people online than this, the public pages show no count. Admin always shows the real number. */
export const MIN_ONLINE_SHOWN = 50;

/** The count a public page shows, or null while it stays hidden. Always the real number, never padded. */
export function shownOnline(online: unknown): number | null {
  const count = Math.floor(Number(online));
  return Number.isFinite(count) && count >= MIN_ONLINE_SHOWN ? count : null;
}
