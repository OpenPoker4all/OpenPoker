import type { ClubFreeWeek as Week, ClubMembershipStatus } from '../lib/organizers-api';
import { appLocale } from '../lib/appLocale';

interface Props { week: Week; status?: ClubMembershipStatus; paid: boolean; busy: boolean; onStart: () => void; onLeave: () => void }

/** The free week for new members of a paid Club: the offer, the days left, then the way to stay. */
export function ClubFreeWeek({ week, status, paid, busy, onStart, onLeave }: Props) {
  if (week.available) return (
    <div className="org-free-week">
      <p>New members play free for 7 days. No payment is needed to start.</p>
      <button type="button" className="org-primary" disabled={busy} onClick={onStart}>Start my free week</button>
      <p>After that, the club entry fee applies. Nothing is charged automatically.</p>
    </div>
  );
  if (week.active && week.expiresAt) return (
    <div className="org-free-week">
      <p><strong>Your free week ends on</strong> <time dateTime={week.expiresAt}>{new Date(week.expiresAt).toLocaleString(appLocale(), { dateStyle: 'medium', timeStyle: 'short' })}</time></p>
      {paid && <p>Pay the club entry before then to stay a member without a break.</p>}
      <button type="button" disabled={busy} onClick={onLeave}>Leave club</button>
    </div>
  );
  // Someone who paid, left or was declined reads that instead.
  if (week.used && !status && paid) return <p className="org-free-week">Your free week has ended. Pay the club entry to come back.</p>;
  return null;
}
