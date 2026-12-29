import type { ReactNode } from 'react';
import type { OrganizerClub } from '../lib/organizers-api';
import { appLocale } from '../lib/appLocale';

/** Line icons on the same 24-unit grid as the My Page hub icons. */
const ICONS = {
  members: <><circle cx="9" cy="8.5" r="3" /><path d="M3.5 19a5.5 5.5 0 0 1 11 0" /><circle cx="17" cy="9.5" r="2.4" /><path d="M15.5 14.2A4.5 4.5 0 0 1 21 18.5" /></>,
  hands: <><rect x="4" y="5" width="9" height="13" rx="1.8" transform="rotate(-10 8.5 11.5)" /><path d="m14.6 6.2 4 .8a1.8 1.8 0 0 1 1.4 2.1l-1.7 8.6a1.8 1.8 0 0 1-2.1 1.4l-3.4-.7" /></>,
  entries: <><path d="M3.5 7h17v3.2a1.9 1.9 0 0 0 0 3.6V17h-17v-3.2a1.9 1.9 0 0 0 0-3.6Z" /><path d="M14.5 7.5v1.6M14.5 11.2v1.6M14.5 14.9v1.6" /></>,
  biggest: <><path d="M7.5 4h9v5.5a4.5 4.5 0 0 1-9 0Z" /><path d="M7.5 5.5H4.2c0 3 1.2 4.7 3.6 5M16.5 5.5h3.3c0 3-1.2 4.7-3.6 5M12 14v3.5M8.5 20h7M9.8 20c0-1.5.9-2.5 2.2-2.5s2.2 1 2.2 2.5" /></>,
  burned: <path d="M12 3c.6 3-4.8 5.2-4.8 10.2a4.9 4.9 0 0 0 9.7.6c.3-2.2-.8-3.7-1.7-4.9-.4 1.3-1 1.9-1.8 2.2C13.9 8 13.7 5 12 3Z" />,
};

function Stat({ icon, label, value, recent }: { icon: ReactNode; label: string; value: number; recent?: boolean }) {
  return <div className="org-stat">
    <span className="org-stat-top">
      <span className="org-stat-icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg></span>
      {recent && <span className="org-stat-period">30 days</span>}
    </span>
    <strong>{value.toLocaleString(appLocale())}</strong>
    <span className="org-stat-label">{label}</span>
  </div>;
}

/** The numbers on a club's profile. All but the members cover the last 30 days. */
export function ClubStats({ club }: { club: Pick<OrganizerClub, 'memberCount' | 'hands30d' | 'tournamentEntrants30d' | 'maxTournamentEntrants' | 'cashChipRake30d'> }) {
  return <div className="org-stats">
    <Stat icon={ICONS.members} label="Members" value={club.memberCount} />
    <Stat icon={ICONS.hands} label="Hands" value={club.hands30d} recent />
    <Stat icon={ICONS.entries} label="Entries" value={club.tournamentEntrants30d} recent />
    <Stat icon={ICONS.biggest} label="Biggest event" value={club.maxTournamentEntrants} recent />
    <Stat icon={ICONS.burned} label="Rake burned" value={club.cashChipRake30d} recent />
  </div>;
}
