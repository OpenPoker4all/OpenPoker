import { GamingoFreePlay } from '../components/GamingoFreePlay';
import { CasinoAccessBanner } from '../components/CasinoAccessBanner';
import { casinoAccess } from '../lib/casinoAccess';
import { accountIdentity } from '../lib/accountHub';
import React, { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { PageShell } from '../components/PageShell';
import { Baccarat } from '../casino/tables/Baccarat';
import { Blackjack } from '../casino/tables/Blackjack';
import { Crash } from '../casino/tables/Crash';
import { DragonTiger } from '../casino/tables/DragonTiger';
import { Roulette } from '../casino/tables/Roulette';
import { SicBo } from '../casino/tables/SicBo';
import { MobileCasino } from '../components/mobile/MobileCasino';
import { MobileShell } from '../components/mobile/MobileShell';
import { casinoTabFromRoute } from '../components/mobile/casinoGames';
import { useIsPhone } from '../lib/useIsPhone';
import { WinnersTicker } from '../components/WinnersTicker';
import { loadSlotGames, loadWinners, type SlotGame, type WinnerRow } from '../lib/slotGames';
import { gamesLabel, hubGameCount, slotsWording } from '../lib/casinoHub';
import { CASINO_ART, PROMO_ART } from '../lib/promoArt';
import '../casino/casino-tables.css';
import { slotArt } from '../lib/slotArt';
import { CREATOR_NAME } from '../lib/creator';

/** Shown in the hub but not playable yet. */
const COMING_SOON: ReadonlySet<string> = new Set(['holdem']);
type HubCard = Readonly<{ key: string; name: string; art: string; desc: string; to: string }>;

const HUB_GAMES = [
  { key: 'slots', name: 'Slots', art: CASINO_ART.slots, desc: '', tags: ['slots'] },
  { key: 'roulette', name: 'Roulette', art: CASINO_ART.roulette, desc: 'European wheel', tags: ['table'] },
  { key: 'blackjack', name: 'Blackjack', art: CASINO_ART.blackjack, desc: 'Classic 21', tags: ['table'] },
  { key: 'crash', name: 'Crash', art: CASINO_ART.crash, desc: 'Cash out before it crashes', tags: ['arcade'] },
  { key: 'baccarat', name: 'Baccarat', art: CASINO_ART.baccarat, desc: 'Player vs Banker', tags: ['table'] },
  { key: 'dragontiger', name: 'Dragon Tiger', art: CASINO_ART.dragontiger, desc: 'Fast card duel', tags: ['table'] },
  { key: 'sicbo', name: 'Sic Bo', art: CASINO_ART.sicbo, desc: 'Three dice', tags: ['table'] },
  { key: 'holdem', name: "Casino Hold'em", art: CASINO_ART.holdem, desc: 'Poker vs dealer', tags: ['table', 'poker'] },
];
const HUB_CATEGORIES = [
  { key: 'all', label: 'All' }, { key: 'slots', label: 'Slots' }, { key: 'table', label: 'Table' },
  { key: 'arcade', label: 'Arcade' }, { key: 'poker', label: 'Poker' },
];
const HUB_SECTIONS = [
  { key: 'table', label: 'Table games', keys: ['blackjack', 'roulette', 'baccarat', 'dragontiger', 'sicbo'] },
  { key: 'slots', label: 'Slots', keys: ['slots'] },
  { key: 'arcade', label: 'Arcade', keys: ['crash'] },
  { key: 'poker', label: 'Poker', keys: ['holdem'] },
];
const HUB_SLIDES = [
  { key: 'slots', accent: '#f2c45c', art: PROMO_ART.casinoSlots, kicker: 'Only on OpenPlayers', title: '', sub: 'Explore the reels with play chips.', cta: 'Browse slots', to: '/slots' },
  { key: 'crash', accent: '#48c8e0', art: PROMO_ART.casinoCrash, kicker: 'Crash', title: 'Cash out before it pops.', sub: 'The multiplier climbs until it does not. You decide when to leave.', cta: 'Play Crash', tab: 'crash' },
  { key: 'freebie', accent: '#c05cff', art: PROMO_ART.casinoFreebie, kicker: 'Every day', title: 'Free play chips.', sub: 'Claim the daily freebie and take it straight to the reels.', cta: 'Claim now', to: '/rewards' },
];
const KIND_LABEL: Record<string, string> = { slots: 'Slots', roulette: 'Roulette', crash_win: 'Crash', blackjack: 'Blackjack' };

export function Casino() {
  const { navigate, route, user } = useApp();
  const isPhone = useIsPhone();
  const tab = casinoTabFromRoute(route);
  const [category, setCategory] = useState('all');
  const [slide, setSlide] = useState(0);
  const [winners, setWinners] = useState<WinnerRow[]>([]);
  const [slotGames, setSlotGames] = useState<readonly SlotGame[]>([]);
  const slotCount = slotGames.length || null;
  useEffect(() => {
    let cancelled = false;
    loadSlotGames().then((games) => { if (!cancelled) setSlotGames(games); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadWinners(14).then((feed) => { if (!cancelled) setWinners(feed.winners); }).catch(() => {});
    return () => { cancelled = true; };
  }, []);
  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const id = window.setInterval(() => setSlide((s) => (s + 1) % HUB_SLIDES.length), 6500);
    return () => window.clearInterval(id);
  }, []);

  if (tab === 'roulette') return <Roulette />;
  if (tab === 'blackjack') return <Blackjack />;
  if (tab === 'crash') return <Crash />;
  if (tab === 'baccarat') return <Baccarat />;
  if (tab === 'dragontiger') return <DragonTiger />;
  if (tab === 'sicbo') return <SicBo />;
  const access = casinoAccess(user, accountIdentity(user));
  if (isPhone) return <MobileShell showBrand><MobileCasino top={<><CasinoAccessBanner />{access.showGamingo && user && <GamingoFreePlay key={user.id} />}</>} /></MobileShell>;

  const wording = slotsWording(slotCount);
  const games = HUB_GAMES.map((g) => (g.key === 'slots' ? { ...g, desc: wording.desc } : g));
  const slides = HUB_SLIDES.map((s) => (s.key === 'slots' ? { ...s, title: wording.title } : s));
  const shown = category === 'all' ? games : games.filter((g) => g.tags.includes(category));
  const shownLabel = HUB_CATEGORIES.find((c) => c.key === category)?.label ?? 'Games';
  /** The Slots entry opens into one tile per slot game once the catalogue is here. */
  const cardsOf = (g: typeof games[number]): readonly HubCard[] => (g.key === 'slots' && slotGames.length
    ? slotGames.map((x) => ({ key: x.id, name: x.name, art: slotArt(x.id).src, desc: x.tagline, to: `/slots/${x.id}` }))
    : [{ key: g.key, name: g.name, art: g.art, desc: g.desc, to: g.key === 'slots' ? '/slots' : `/casino?game=${g.key}` }]);
  const go = (target?: string, nextTab?: string) => {
    if (target) navigate(target);
    else if (nextTab) navigate(`/casino?game=${nextTab}`);
  };

  return (
    <PageShell activeTop="casino">
      <div className="page">
        <CasinoAccessBanner />
        {access.showGamingo && user && <GamingoFreePlay key={user.id} />}
        <div className="casino-hero" aria-roledescription="carousel" aria-label="Casino highlights">
          {slides.map((s, i) => (
            <div key={s.key} data-slide={s.key} className={'casino-hero-slide' + (i === slide ? ' on' : '')} style={{ ['--accent' as any]: s.accent }} aria-hidden={i !== slide}>
              <img className="casino-hero-backdrop" src={s.art} alt="" aria-hidden="true" />
              <img className="casino-hero-art" src={s.art} alt="" />
              <div className="casino-hero-copy">
                <small>{s.kicker}</small>
                <b>{s.title}</b>
                <span>{s.sub}</span>
              </div>
              <button type="button" className="casino-hero-cta" onClick={() => go(s.to, s.tab)} tabIndex={i === slide ? 0 : -1}>{s.cta} →</button>
            </div>
          ))}
          <div className="casino-hero-dots" role="tablist" aria-label="Choose slide">
            {slides.map((s, i) => (
              <button key={s.key} type="button" role="tab" aria-selected={i === slide} aria-label={s.title} className={i === slide ? 'on' : ''} onClick={() => setSlide(i)} />
            ))}
          </div>
        </div>

        <nav className="slots-chips" aria-label="Casino categories">
          {HUB_CATEGORIES.map((c) => (
            <button key={c.key} type="button" className={'slots-chip' + (category === c.key ? ' on' : '')} aria-pressed={category === c.key} onClick={() => setCategory(c.key)}>{c.label}</button>
          ))}
        </nav>

        <WinnersTicker winners={winners} labelFor={(w) => KIND_LABEL[w.kind] || w.memo} empty="No casino wins yet today — take a seat." />

        {category === 'all' ? HUB_SECTIONS.map((sec) => {
          const items = games.filter((g) => sec.keys.includes(g.key));
          if (!items.length) return null;
          return (
            <section key={sec.key} className="casino-section" aria-labelledby={'cs-' + sec.key}>
              <div className="casino-hub-head"><h2 id={'cs-' + sec.key}>{sec.label}</h2><span className="muted small">{gamesLabel(hubGameCount(items.map((g) => g.key), slotCount))}</span></div>
              <div className="casino-row">{items.flatMap(cardsOf).map((c) => <CasinoCard key={c.key} card={c} onOpen={navigate} />)}</div>
            </section>
          );
        }) : (
          <>
            <div className="casino-hub-head"><h2>{shownLabel}</h2><span className="muted small">{gamesLabel(hubGameCount(shown.map((g) => g.key), slotCount))}</span></div>
            <div className="grid g3">{shown.flatMap(cardsOf).map((c) => <CasinoCard key={c.key} card={c} onOpen={navigate} />)}</div>
          </>
        )}
      </div>
    </PageShell>
  );
}

function CasinoCard({ card, onOpen }: { card: HubCard; onOpen: (to: string) => void }) {
  const soon = COMING_SOON.has(card.key);
  return (
    <button type="button" className={'casino-card' + (soon ? ' is-soon' : '')} disabled={soon} onClick={() => onOpen(card.to)}>
      <img className="casino-card-art" src={card.art} alt="" />
      <span className="casino-card-shade" />
      <span className="cc-name">{card.name}</span>
      <span className="cc-desc">{card.desc}</span>
      <span className="cc-creator">{soon ? 'Coming soon' : `By ${CREATOR_NAME}`}</span>
      {!soon && <span className="cc-play">Play →</span>}
    </button>
  );
}
