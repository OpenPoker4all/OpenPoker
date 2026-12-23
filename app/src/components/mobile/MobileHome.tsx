import { TableCrowd } from '../TableCrowd';
import React, { useEffect, useRef, useState } from 'react';
import { type LobbyTable } from '../../lib/api';
import { tableStakes } from '../../lib/tableStakes';
import { playMoney } from '../../lib/tournamentMoney';
import { useApp } from '../../lib/store';
import { HERO_INTERVAL_MS, HERO_SLIDES, PROMO_CARDS, stepSlide, type HomeTarget } from '../../lib/homeContent';
import { MobileShell } from './MobileShell';
import { HeroSparks } from './HeroSparks';
import { menuIconSrc } from '../../lib/menuIcons';
import { PHONE_MENU_EMBLEM } from '../../lib/menuArt';
import { CASINO_GAMES } from './casinoGames';
import { CrownSpotlight } from '../CrownSpotlight';
import { seatedLabel } from '../../lib/seatedLabel';

const LIVE_ROW_SIZE = 5;

type Props = {
  tables: readonly LobbyTable[];
  online: number;
  jackpot: number;
  jumpBackIn: { table: LobbyTable; recent: boolean } | null;
  gameLabel: (t: LobbyTable) => string;
  onJoin: (t: LobbyTable) => void;
  onTarget: (target: HomeTarget) => void;
};

function liveTables(tables: readonly LobbyTable[]): LobbyTable[] {
  return [...tables].filter((t) => t.players > 0 && !t.private).sort((a, b) => b.players - a.players).slice(0, LIVE_ROW_SIZE);
}

/** One message, one CTA: photo-real banner art with a live spark layer in the slide's colours. */
function PhoneHero({ onTarget }: { onTarget: (target: HomeTarget) => void }) {
  const { navigate } = useApp();
  const [idx, setIdx] = useState(0);
  const touchX = useRef<number | null>(null);
  useEffect(() => {
    const id = window.setInterval(() => setIdx((i) => stepSlide(i, 1, HERO_SLIDES.length)), HERO_INTERVAL_MS);
    return () => window.clearInterval(id);
  }, []);
  const slide = HERO_SLIDES[idx];
  const onTouchStart = (e: React.TouchEvent) => { touchX.current = e.touches[0].clientX; };
  const onTouchEnd = (e: React.TouchEvent) => {
    if (touchX.current == null) return;
    const dx = e.changedTouches[0].clientX - touchX.current;
    touchX.current = null;
    if (Math.abs(dx) > 40) setIdx((i) => stepSlide(i, dx < 0 ? 1 : -1, HERO_SLIDES.length));
  };
  return (
    <section className="p-hero" aria-roledescription="carousel" aria-label="Featured" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      {HERO_SLIDES.map((s, i) => (
        <div key={s.key} className={'p-hero-bg' + (i === idx ? ' on' : '')} style={{ backgroundImage: `url(${s.artPhone})` }} aria-hidden={i !== idx} />
      ))}
      <HeroSparks hues={slide.sparkHues} />
      <span className="p-hero-scrim" aria-hidden="true" />
      <div className="p-hero-copy">
        <small>{slide.kicker}</small>
        <h2>{slide.title}</h2>
        <button type="button" className="p-hero-cta" onClick={() => onTarget(slide.target)}>{slide.cta} →</button>
      </div>
      <div className="p-hero-dots" aria-hidden="true">
        {HERO_SLIDES.map((s, i) => <span key={s.key} className={i === idx ? 'on' : ''} />)}
      </div>
      {!slide && <button type="button" onClick={() => navigate('/')}>Home</button>}
    </section>
  );
}

export function MobileHome({ tables, jackpot, jumpBackIn, gameLabel, onJoin, onTarget }: Props) {
  const { navigate } = useApp();
  const live = liveTables(tables);
  return (
    <MobileShell showBrand>
      <div className="phome">
        <PhoneHero onTarget={onTarget} />

        <button type="button" className="p-jackpot" onClick={() => navigate('/tournaments')}>
          <span>BAD BEAT JACKPOT</span>
          <b>{playMoney(jackpot)}</b>
        </button>
        <TableCrowd tables={tables} />

        <nav className="p-actions" aria-label="Quick actions">
          <button type="button" onClick={() => navigate('/?play=1')}><img className="p-action-ico" src={PHONE_MENU_EMBLEM.poker} alt="" />Poker</button>
          <button type="button" onClick={() => navigate('/tournaments')}><img className="p-action-ico" src={PHONE_MENU_EMBLEM.events} alt="" />Tournaments</button>
          <button type="button" onClick={() => navigate('/casino')}><img className="p-action-ico" src={PHONE_MENU_EMBLEM.casino} alt="" />Casino</button>
          <button type="button" onClick={() => navigate('/rewards')}><img className="p-action-ico" src={PHONE_MENU_EMBLEM.rewards} alt="" />Rewards</button>
        </nav>

        <nav className="network-links" aria-label="Explore OpenPlayers">
          <button onClick={() => navigate('/slots')}>Slots</button>
          <button onClick={() => navigate('/organizers')}>Organizers</button>
          <button onClick={() => navigate('/creators')}>Creators</button>
          <button onClick={() => navigate('/marketplace')}>Marketplace</button>
        </nav>

        <section className="p-section" aria-labelledby="p-foryou">
          <div className="p-head"><h2 id="p-foryou">For You</h2></div>
          <div className="p-feed">
            <CrownSpotlight compact />
            {jumpBackIn && (({ table, recent }) => (
              <button type="button" className="p-jump" onClick={() => onJoin(table)}>
                <span className="p-jump-copy">
                  <small>{recent ? 'Jump back in' : 'Open seat now'}</small>
                  <b>{table.name}</b>
                  <em>{gameLabel(table)} · {seatedLabel(table)}</em>
                </span>
                <span className="p-jump-go">{recent ? 'Rejoin' : 'Join'}</span>
              </button>
            ))(jumpBackIn)}
            <div className="p-rail" role="list" aria-label="Promotions">
              {PROMO_CARDS.map((c) => (
                <button key={c.key} type="button" role="listitem" className="p-rail-card" onClick={() => onTarget(c.target)}>
                  <span className="p-rail-art" style={{ backgroundImage: `url(${c.art})` }} aria-hidden="true" />
                  <span className="p-rail-copy"><b>{c.title}</b><small>{c.sub}</small></span>
                </button>
              ))}
            </div>
          </div>
        </section>

        {live.length > 0 && (
          <section className="p-section" aria-labelledby="p-live">
            <div className="p-head"><h2 id="p-live">Live tables</h2><button type="button" onClick={() => navigate('/?play=1')}>See all</button></div>
            <div className="p-list">
              {live.map((t) => (
                <button key={t.id} type="button" className="p-table" onClick={() => navigate(`/table/${t.id}?observe=1`)}>
                  <span className="p-live-dot" aria-hidden="true" />
                  <span className="p-table-copy"><b>{t.name}</b><small>{gameLabel(t)} · {tableStakes(t)}</small></span>
                  <span className="p-seats">{t.players}/{t.seats}</span>
                  <i aria-hidden="true">›</i>
                </button>
              ))}
            </div>
          </section>
        )}

        <section className="p-section" aria-labelledby="p-casino">
          <div className="p-head"><h2 id="p-casino">Casino</h2><button type="button" onClick={() => navigate('/casino')}>View all</button></div>
          <div className="p-list">
            {CASINO_GAMES.slice(0, 3).map((g) => (
              <button key={g.key} type="button" className="p-casino-row" onClick={() => navigate(g.route)}>
                <img className="p-casino-icon" src={menuIconSrc(g.badge)} alt="" width={44} height={44} />
                <span><b>{g.name}</b><small>{g.desc}</small></span>
                <i aria-hidden="true">›</i>
              </button>
            ))}
          </div>
        </section>

        <p className="p-legal">18+ · Demo and organizer balances stay separate</p>
      </div>
    </MobileShell>
  );
}
