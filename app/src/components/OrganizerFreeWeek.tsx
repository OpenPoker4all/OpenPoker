// SPDX-License-Identifier: AGPL-3.0-only
import type { OrganizerFreeWeekStatus } from '../lib/organizer-billing-api';
import { appLocale } from '../lib/appLocale';
import { useFreeWeekCovers } from '../lib/useFreeWeekCovers';

const endDay = (iso: string) => new Date(iso).toLocaleDateString(appLocale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Launch offer: the first members get Organizer and Creator membership and every plugin free for a week, with no payment. */
export function OrganizerFreeWeek({ week, busy, onStart }: { week: OrganizerFreeWeekStatus; busy: boolean; onStart: () => void }) {
  // The status is a snapshot: the card must stop saying "free" the moment the week ends.
  const covers = useFreeWeekCovers(week);
  if (covers && week.expires_at) {
    return (
      <article className="mp-free-week mp-free-week-on" aria-label="Organizer free week">
        <span className="mp-eyebrow">FREE WEEK</span>
        <h3>Every plugin is free</h3>
        <p className="mp-free-week-until"><span>Free until</span> <b>{endDay(week.expires_at)}</b></p>
        <p>Cash tables, tournaments and Spin & Go: no setup or hourly fees this week.</p>
      </article>
    );
  }
  if (!week.available) return null;
  return (
    <article className="mp-free-week" aria-label="Organizer free week">
      <span className="mp-eyebrow">{`FIRST ${week.limit} MEMBERS`}</span>
      <h3>{`${week.days} days free, every plugin included`}</h3>
      <p>{`Organizer and Creator membership, game hosting and 3D Card Squeeze are free for ${week.days} days. No payment needed.`}</p>
      <button type="button" className="mp-button mp-button-primary mp-button-large" disabled={busy} onClick={onStart}>
        {busy ? 'Starting…' : 'Start my free week'}
      </button>
      <small>{`${week.remaining} of ${week.limit} free weeks left`}</small>
    </article>
  );
}
