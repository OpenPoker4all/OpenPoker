import React, { useEffect, useRef } from 'react';
import { type LobbyTable } from '../../lib/api';
import { tableStakes } from '../../lib/tableStakes';
import { useApp } from '../../lib/store';
import type { HomeTarget } from '../../lib/homeContent';
import { monthlyCampaign } from '../../lib/heroCampaign';
import { TvLiveTable, useTvTables } from './TvLiveTable';
import { ForYouRow } from './ForYouRow';
import { HeroCarousel } from './HeroCarousel';
import { seasonFor } from '../../lib/season';
import { TableCrowd } from '../TableCrowd';
import { shownOnline } from '../../lib/onlineCount';
import { desktopHeroSlides } from '../../lib/desktopHero';
import { appLocale } from '../../lib/appLocale';
import { playMoney } from '../../lib/tournamentMoney';

const CREATIVE = '/assets/ui/creatives';
const TABLE_ART = ['tv-0.png', 'tv-1.png', 'tv-2.png', 'tv-3.png'];

/** Featured tournament cards: wordless 3D art (subject on the left), title drawn on the right. */
const FEATURED_TOURNAMENTS = [
  { art: 'tourn-masters.webp', title: 'Masters', when: 'Weekly', sub: 'The biggest field of the week' },
  { art: 'tourn-weekender.webp', title: 'Weekender', when: 'Weekends', sub: 'Saturday and Sunday specials' },
  { art: 'tourn-daily.webp', title: 'Daily Guarantees', when: 'Every day', sub: 'Guaranteed prize pools, every day' },
] as const;

type Props = {
  tables: readonly LobbyTable[];
  online: number;
  onTarget: (target: HomeTarget) => void;
  onJoin: (t: LobbyTable) => void;
};

/** Casino tiles (art 7d–7g): wordless, so the name is live text. */
const CASINO_GAMES = [
  { art: 'casino-olympus-gold.webp', id: 'olympus-gold', label: 'Olympus Gold', badge: 'CLASSIC', volatility: 'Medium', sub: 'Thunder, gold and a god who pays', tone: 'gold' },
  { art: 'casino-disco-cat.webp', id: 'disco-cat', label: 'Disco Cat', badge: 'NEW', volatility: 'Low', sub: 'Neon nights with the coolest cat in town', tone: 'violet' },
  { art: 'casino-robo-rush.webp', id: 'robo-rush', label: 'Robo Rush', badge: 'HOT', volatility: 'Low', sub: 'Fast reels, big sparks, one happy robot', tone: 'cyan' },
  { art: 'casino-clover-cash.webp', id: 'clover-cash', label: 'Clover Cash', badge: 'JACKPOT', volatility: 'High', sub: 'A sly fox guards the pot of gold', tone: 'green' },
] as const;

/** The reference Poker Home: hero, For You, TV, Tournaments For You, Special Features, Casino. */
export function HomeFeed({ tables, online, onTarget, onJoin }: Props) {
  const { navigate, brand, meta } = useApp();
  const onlineShown = shownOnline(online);
  const feedRef = useRef<HTMLDivElement>(null);
  const tvRowRef = useRef<HTMLDivElement>(null);
  const live = useTvTables(tvRowRef);
  useEffect(() => {
    const root = feedRef.current;
    if (!root) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const cleanups: (() => void)[] = [];
    root.querySelectorAll<HTMLElement>('.tilt').forEach((el) => {
      const move = (e: PointerEvent) => {
        const r = el.getBoundingClientRect();
        const px = (e.clientX - r.left) / r.width;
        const py = (e.clientY - r.top) / r.height;
        el.style.setProperty('--rx', `${(0.5 - py) * 9}deg`);
        el.style.setProperty('--ry', `${(px - 0.5) * 11}deg`);
        el.style.setProperty('--mx', `${px * 100}%`);
        el.style.setProperty('--my', `${py * 100}%`);
      };
      const leave = () => { el.style.setProperty('--rx', '0deg'); el.style.setProperty('--ry', '0deg'); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerleave', leave);
      cleanups.push(() => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); });
    });
    const spot = (e: PointerEvent) => {
      const r = root.getBoundingClientRect();
      root.style.setProperty('--px', `${((e.clientX - r.left) / r.width) * 100}%`);
      root.style.setProperty('--py', `${((e.clientY - r.top + root.scrollTop) / r.height) * 100}%`);
    };
    root.addEventListener('pointermove', spot);
    cleanups.push(() => root.removeEventListener('pointermove', spot));
    return () => cleanups.forEach((c) => c());
  }, []);

  const busiest = [...tables].filter((t) => !t.private).sort((a, b) => b.players - a.players).slice(0, 4);
  const campaign = monthlyCampaign(new Date());
  const heroSlides = desktopHeroSlides({ month: campaign.month, ends: campaign.ends, jackpot: playMoney(meta.jackpot) });
  // Live hands first (from /api/tv); the slots left show the busiest lobby tables as before.
  const liveIds = new Set(live.map((t) => t.id));
  const idle = busiest.filter((t) => !liveIds.has(t.id));
  const tv = TABLE_ART.slice(live.length).map((art, i) => ({ art, table: idle[i] || null }));

  return (
    <div className="home-feed" ref={feedRef}>
      <div className="hf-bokeh" aria-hidden="true"><i /><i /><i /><i /><i /><i /></div>
      <HeroCarousel slides={heroSlides} onTarget={onTarget} season={seasonFor(new Date())} />

      <section className="hf-section" aria-labelledby="hf-foryou">
        <div className="hf-head"><img className="hf-head-emblem" src="/assets/ui/emblems/emblem-crown.webp" alt="" /><h2 id="hf-foryou">For You</h2></div>
        <ForYouRow tables={tables} busiest={busiest} onTarget={onTarget} onJoin={onJoin} />
      </section>

      <section className="hf-section" aria-labelledby="hf-tv">
        <div className="hf-head"><img className="hf-head-emblem" src="/assets/ui/emblems/emblem-holdem.webp" alt="" /><h2 id="hf-tv">OpenPlayers.TV</h2></div>
        <div className="hf-row hf-tv-row" ref={tvRowRef}>
          {live.map((t, i) => <TvLiveTable key={t.id} table={t} slot={i} />)}
          {tv.map(({ art, table }, i) => (
            <button key={i} type="button" className="hf-tv tilt" onClick={() => (table ? navigate(`/table/${table.id}?observe=1`) : navigate('/?play=1'))} aria-label={table ? `Watch ${table.name}, ${tableStakes(table)}, ${table.players} of ${table.seats} seated` : 'Browse tables'}>
              <img className="hf-tv-thumb" src={`${CREATIVE}/${art}`} alt="" />
              <span className="hf-tv-body">
                <b>{table ? table.name : 'Open a table'}</b>
                {table ? (
                  <span className="hf-tv-meta">
                    <i className="hf-tv-stakes">{tableStakes(table)}</i>
                    <span className="hf-tv-seats" aria-hidden="true">
                      {Array.from({ length: table.seats }, (_, k) => <i key={k} className={k < table.players ? 'on' : undefined} />)}
                    </span>
                    <small>{table.players}/{table.seats}</small>
                  </span>
                ) : (
                  <small className="hf-tv-idle">Live from the floor</small>
                )}
                <em className="hf-tv-watch" aria-hidden="true">Watch</em>
              </span>
            </button>
          ))}
        </div>
      </section>

      <section className="hf-section" aria-labelledby="hf-tourn">
        <div className="hf-head"><img className="hf-head-emblem" src="/assets/ui/emblems/emblem-trophy.webp" alt="" /><h2 id="hf-tourn">Tournaments For You</h2><button type="button" onClick={() => navigate('/tournaments')}>View all</button></div>
        <div className="hf-row">
          {FEATURED_TOURNAMENTS.map((t) => (
            <button key={t.art} type="button" className="hf-card hf-tourn tilt" onClick={() => navigate('/tournaments')} aria-label={`${t.title}, ${t.when}: open tournaments`}>
              <img src={`${CREATIVE}/${t.art}`} alt="" />
              <span className="hf-tourn-when">{t.when}</span>
              <span className="hf-live-label hf-tourn-label"><b>{t.title}</b><small>{t.sub}</small></span>
              <span className="hf-tourn-go" aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>

      <section className="hf-section" aria-labelledby="hf-features">
        <div className="hf-head"><img className="hf-head-emblem" src="/assets/ui/emblems/emblem-bolt.webp" alt="" /><h2 id="hf-features">Special Features</h2></div>
        <div className="hf-row">
          {[
            { art: 'feature-time-bank.webp', label: 'Time Bank Card', sub: 'Extra seconds for the hard spots', to: '/settings' },
            { art: 'feature-run-it-twice.webp', label: 'Run It Twice', sub: 'Two boards when you are all-in', to: '/settings' },
            { art: 'feature-social.webp', label: 'Social Features', sub: 'Chat and reactions at the table', to: '/support' },
            { art: 'feature-hand-history.webp', label: 'Hand History', sub: 'Your recent hands and results', to: '/hand-history' },
          ].map((f) => (
            <button key={f.art} type="button" className="hf-card hf-feature tilt" onClick={() => navigate(f.to)} aria-label={f.label}>
              <img src={`${CREATIVE}/${f.art}`} alt="" />
              <span className="hf-live-label hf-feature-label"><b>{f.label}</b><small>{f.sub}</small></span>
              <span className="hf-feature-go" aria-hidden="true" />
            </button>
          ))}
        </div>
      </section>

      <section className="hf-section" aria-labelledby="hf-casino">
        <div className="hf-head"><img className="hf-head-emblem" src="/assets/ui/emblems/emblem-slots.webp" alt="" /><h2 id="hf-casino">Casino</h2><button type="button" onClick={() => navigate('/casino')}>View all</button></div>
        <div className="hf-row">
          {CASINO_GAMES.map((g) => (
            <button key={g.art} type="button" className={`hf-card hf-casino tone-${g.tone} tilt`} onClick={() => navigate(`/slots/${g.id}`)} aria-label={`Play ${g.label}, ${g.volatility.toLowerCase()} volatility`}>
              <img src={`${CREATIVE}/${g.art}`} alt="" />
              <span className="hf-casino-badge" aria-hidden="true">{g.badge}</span>
              <span className="hf-live-label hf-casino-label">
                <b>{g.label}</b>
                <small>{g.sub}</small>
                <span className={`hf-casino-vol vol-${g.volatility.toLowerCase()}`} aria-hidden="true"><i /><i /><i />{g.volatility}</span>
              </span>
              <span className="hf-casino-play" aria-hidden="true">Play</span>
            </button>
          ))}
        </div>
      </section>

      <footer className="hf-foot">
        <img className="hf-foot-logo" src={brand.logo} alt="" />
        {onlineShown !== null && <span className="hf-foot-online">{onlineShown.toLocaleString(appLocale())} online</span>}
        <TableCrowd tables={tables} />
        <span className="hf-foot-note">Play money only · no cash value</span>
        <button type="button" onClick={() => navigate('/support')}>Security and Ecology Policy</button>
        <button type="button" onClick={() => navigate('/support')}>help@openplayers.live</button>
      </footer>
    </div>
  );
}
