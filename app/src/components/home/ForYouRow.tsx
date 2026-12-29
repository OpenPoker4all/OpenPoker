import React, { useEffect, useState } from 'react';
import { api, type LobbyTable } from '../../lib/api';
import { tableStakes } from '../../lib/tableStakes';
import { useApp } from '../../lib/store';
import type { HomeTarget } from '../../lib/homeContent';
import { playMoney, playName, tournamentMoney, usesWholePlayChips } from '../../lib/tournamentMoney';
import {
  agoLabel, durationLabel, nextUtcMidnight, pickLiveSeries, readOwnRecentTable, type SeriesEvent,
} from '../../lib/forYou';
import { appLocale } from '../../lib/appLocale';
import { seatedLabel } from '../../lib/seatedLabel';

const CREATIVE = '/assets/ui/creatives';
const CLOCK_MS = 30_000;
const DAY_MS = 86_400_000;

/** A guarantee in cents whichever unit the event stores it in (GG catalog events: whole Play Money). */
const guaranteeCents = (t: SeriesEvent) => (Number(t.gtd) || 0) * (usesWholePlayChips(t) ? 100 : 1);
const EVENTS_MS = 5 * 60_000;
const RING_R = 15;
const RING_C = 2 * Math.PI * RING_R;

/** Play Money amounts never carry a dollar sign: "12.50 Play Money". */
const pm = (cents: number) => `${playMoney(cents).replace(/\.00$/, '')} Play Money`;

type Daily = { claimed: boolean; amount: number };
type Ocean = { points: number; progress: number; level: { name: string }; next: { name: string; min: number } | null };

type Card = {
  key: string; art: string; tone: string; label: string; sub: string; subNode?: React.ReactNode; cta: string;
  fact: React.ReactNode; onClick: () => void;
};

/** The player's own facts for the row; each stays null (static card) until it loads. */
function useForYouData(userId: number | null) {
  const [now, setNow] = useState(() => Date.now());
  const [daily, setDaily] = useState<Daily | null>(null);
  const [ocean, setOcean] = useState<Ocean | null>(null);
  const [events, setEvents] = useState<SeriesEvent[]>([]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let alive = true;
    const load = () => api.tournaments().then((r) => alive && setEvents(r.tournaments || [])).catch(() => {});
    load();
    const t = setInterval(load, EVENTS_MS);
    return () => { alive = false; clearInterval(t); };
  }, []);

  // The daily gift resets at UTC midnight, so its state is read again when the UTC day turns.
  const utcDay = Math.floor(now / DAY_MS);
  useEffect(() => {
    if (!userId) { setDaily(null); setOcean(null); return; }
    let alive = true;
    api.rewardsDaily().then((r) => alive && setDaily(r)).catch(() => alive && setDaily(null));
    api.ocean().then((r) => alive && setOcean(r)).catch(() => alive && setOcean(null));
    return () => { alive = false; };
  }, [userId, utcDay]);

  return { now, daily, ocean, events };
}

function Fact({ kicker, value, live }: { kicker: React.ReactNode; value: string; live?: boolean }) {
  return (
    <span className={`fy-fact${live ? ' is-live' : ''}`}>
      <i>{kicker}</i><strong>{value}</strong>
    </span>
  );
}

function RingFact({ level, progress }: { level: string; progress: number }) {
  const pct = Math.max(0, Math.min(100, Math.round(progress)));
  return (
    <span className="fy-fact fy-ring" role="img" aria-label={`${level}, ${pct}% to the next level`}>
      <svg viewBox="0 0 36 36" aria-hidden="true">
        <circle className="fy-ring-track" cx="18" cy="18" r={RING_R} />
        <circle className="fy-ring-fill" cx="18" cy="18" r={RING_R} strokeDasharray={`${(pct / 100) * RING_C} ${RING_C}`} />
      </svg>
      <span><i>{level}</i><strong>{pct}%</strong></span>
    </span>
  );
}

type Props = {
  tables: readonly LobbyTable[];
  busiest: readonly LobbyTable[];
  onTarget: (target: HomeTarget) => void;
  onJoin: (t: LobbyTable) => void;
};

/** For You: the table you last sat at, the Daily Freebie clock, Rewards progress, the next big event. */
export function ForYouRow({ tables, busiest, onTarget, onJoin }: Props) {
  const { user } = useApp();
  const { now, daily, ocean, events } = useForYouData(user?.id ?? null);

  const recent = readOwnRecentTable(user?.id);
  const recentTable = recent ? tables.find((t) => t.id === recent.id && !t.private) : undefined;
  const seatTable = recentTable || busiest[0];
  const series = pickLiveSeries(events, now, guaranteeCents);

  const cards: Card[] = [
    {
      key: 'recent', art: 'foryou-recent.webp', tone: 'table',
      label: recentTable ? 'Recent game' : 'Busiest table',
      sub: seatTable ? `${seatTable.name}${recentTable && recent ? ` · ${agoLabel(recent.at, now)}` : ''}` : 'Jump back to a live table',
      cta: recentTable ? 'Rejoin' : 'Join',
      fact: seatTable ? <Fact kicker={seatedLabel(seatTable)} value={tableStakes(seatTable)} /> : null,
      onClick: () => (seatTable ? onJoin(seatTable) : onTarget({ route: '/?play=1' })),
    },
    {
      key: 'freebie', art: 'foryou-freebie.webp', tone: 'gift', label: 'Daily Freebie',
      sub: !daily ? 'A free gift every day' : daily.claimed ? `Claimed ${pm(daily.amount)}` : 'Free chips waiting for you',
      cta: daily?.claimed ? 'Open' : 'Claim',
      fact: !daily ? null : daily.claimed
        ? <Fact kicker="Next gift in" value={durationLabel(nextUtcMidnight(now) - now)} />
        : <Fact kicker="Today's gift" value="Ready" live />,
      // The gift is opened in Pass & Missions.
      onClick: () => onTarget({ route: '/openplayers-pass' }),
    },
    {
      key: 'ocean', art: 'foryou-ocean.webp', tone: 'ocean', label: 'OpenPlayers Rewards',
      sub: !ocean ? 'Level up for bigger hauls' : ocean.next
        ? `${ocean.points.toLocaleString(appLocale())} / ${ocean.next.min.toLocaleString(appLocale())} to ${ocean.next.name}`
        : 'Top level reached',
      // Separate text nodes, so the page translator can translate "to" and the level name.
      subNode: ocean?.next
        ? <>{`${ocean.points.toLocaleString(appLocale())} / ${ocean.next.min.toLocaleString(appLocale())}`} {'to'} {ocean.next.name}</>
        : undefined,
      cta: 'Open',
      fact: ocean ? <RingFact level={ocean.level.name} progress={ocean.progress} /> : null,
      onClick: () => onTarget({ route: '/ocean' }),
    },
    {
      key: 'series', art: 'foryou-live-series.webp', tone: 'stage', label: 'Live Series',
      sub: series ? playName(series.name) : 'Big stages, big guarantees',
      cta: 'View',
      fact: series ? <Fact kicker={<>{'Starts in'} {durationLabel(Date.parse(series.start_at) - now)}</>} value={`${tournamentMoney(series, series.gtd, true)} GTD`} /> : null,
      onClick: () => onTarget({ route: series ? `/tournaments?id=${encodeURIComponent(series.id)}` : '/tournaments' }),
    },
  ];

  return (
    <div className="hf-row">
      {cards.map((c) => (
        <button key={c.key} type="button" className={`hf-card hf-foryou tone-${c.tone} tilt`} aria-label={`${c.label}: ${c.sub}`} onClick={c.onClick}>
          <img src={`${CREATIVE}/${c.art}`} alt="" />
          {c.fact}
          <span className="hf-live-label hf-foryou-label">
            <b>{c.label}</b><small>{c.subNode ?? c.sub}</small><em>{c.cta}</em>
          </span>
        </button>
      ))}
    </div>
  );
}
