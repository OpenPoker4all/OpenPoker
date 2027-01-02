/** The server stores times as UTC text ("2026-12-28 23:39:07"). These read it as UTC, then show the player's own clock. */
export function serverDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const iso = value.includes('T') ? value : value.replace(' ', 'T');
  const zoned = /(?:Z|[+-]\d{2}:?\d{2})$/.test(iso) || iso.length <= 10 ? iso : `${iso}Z`;
  const date = new Date(zoned);
  return Number.isNaN(date.getTime()) ? null : date;
}

const two = (n: number) => String(n).padStart(2, '0');

/** "2026-12-29 01:39" on this device. An unreadable time is shown as it came. */
export function localMinute(value: string | null | undefined): string {
  const d = serverDate(value);
  if (!d) return value ?? '';
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** "2026-12-29" on this device. */
export const localDay = (value: string | null | undefined) => localMinute(value).slice(0, 10);
/** "12-29 01:39" on this device. */
export const localShort = (value: string | null | undefined) => localMinute(value).slice(5);
/** "01:39" on this device. */
export const localClock = (value: string | null | undefined) => localMinute(value).slice(11);

/** Format the event start, independent of when the notification was created. */
export function noticeBody(item: { kind: string; start_at?: string; body: string }): string {
  return item.kind === 'tournament' && serverDate(item.start_at) ? `Starts ${localMinute(item.start_at)}` : item.body;
}
