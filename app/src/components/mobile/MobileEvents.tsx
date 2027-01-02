import {BeatBots} from '../tournaments/BeatBots';
import { fieldLabel } from '../../lib/fieldCount';
import { BrowserSurface, ProtectedImage } from '../BrowserSurface';
import {LateRegistrationClock} from '../tournaments/LateRegistrationClock';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { tournamentMoney, playName } from '../../lib/tournamentMoney';
import { cashChips } from '../../lib/organizer-chips-api';
import { bountyFund } from '../../lib/tournamentPrizes';
import { eventClock, mobileEventOrder, prizeShown } from '../../lib/mobileLobby';
import { buyinBandOf, registrationOpen, tournamentFilterCount, TOURNAMENT_SEARCH_MAX, type TournamentFilters } from '../../lib/tournamentFilters';
import { tournamentFormatBadges } from '../../lib/tournamentBadges';
import { TournamentCategoryRail } from '../TournamentFilterBar';
import { MobileFilterSheet } from './MobileFilterSheet';
import { NavGlyph } from './PhoneIcons';
import { HeroCarousel } from './HeroCarousel';
import { setRevealOrigin } from '../../lib/revealOrigin';
import { CrownSpotlight } from '../CrownSpotlight';
import { appLocale } from '../../lib/appLocale';

const CLOCK_TICK_MS = 1000;
const COMPLETED_INITIAL = 12;
const COMPLETED_STEP = 24;

/** The phone rail covers all core GGPoker / OpenPlayers tournament families (horizontally scrollable). */
const PHONE_CHIPS: readonly string[] = ['all', 'wsop', 'ggmasters', 'mystery', 'bounty', 'rebuy', 'flip', 'shootout', 'phased', 'sat', 'spin'];

/** Daily Freeroll promo banner: art, then rising gold sparks (fixed positions so every render matches). */
const DAILY_FREEROLL_ART = '/assets/tournaments/hero-daily-freeroll.webp';
const HERO_SPARKS: readonly { x: number; size: number; dur: number; delay: number; drift: number }[] = Object.freeze([
  { x: 52, size: 4, dur: 5.2, delay: 0.0, drift: -14 }, { x: 58, size: 3, dur: 6.4, delay: 1.1, drift: 10 },
  { x: 64, size: 5, dur: 4.8, delay: 2.3, drift: -8 }, { x: 70, size: 3, dur: 6.0, delay: 0.6, drift: 16 },
  { x: 76, size: 4, dur: 5.6, delay: 3.1, drift: -18 }, { x: 82, size: 3, dur: 4.6, delay: 1.7, drift: 12 },
  { x: 88, size: 5, dur: 6.8, delay: 2.7, drift: -10 }, { x: 94, size: 3, dur: 5.0, delay: 0.3, drift: 8 },
  { x: 61, size: 3, dur: 7.0, delay: 4.0, drift: 14 }, { x: 73, size: 4, dur: 5.4, delay: 3.6, drift: -12 },
  { x: 85, size: 3, dur: 6.2, delay: 4.6, drift: 6 }, { x: 55, size: 4, dur: 6.6, delay: 5.2, drift: -6 },
]);

/** The four format shortcuts under the hero; each one selects a category of the rail. */
const FORMAT_TILES: readonly { key: string; label: string; emblem: string; tone: string }[] = [
  { key: 'flip', label: 'Speed Flip', emblem: 'bolt', tone: 'red' },
  { key: 'spin', label: 'SNG', emblem: 'wheel', tone: 'gold' },
  { key: 'mystery', label: 'Mystery Bounty', emblem: 'mystery', tone: 'violet' },
  { key: 'bounty', label: 'Bounty Hunters', emblem: 'target', tone: 'amber' },
];

type Props = {
  list: readonly any[];
  registered: readonly string[];
  featured: any | null;
  heroArt?: string;
  filters: TournamentFilters;
  onFilters: (patch: Partial<TournamentFilters>) => void;
  onReset: () => void;
  onOpen: (t: any) => void;
  emptyText: string;
};

function useNow(): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), CLOCK_TICK_MS);
    return () => window.clearInterval(id);
  }, []);
  return now;
}

/** Highlighted events get a banner title, the way the reference marks series and specials. */
function bannerTone(t: any): string {
  const mode = String(t.mode || '').toUpperCase();
  const name = String(t.name || '').toLowerCase();
  if (name.includes('live series') || name.includes('masters')) return 'red';
  if (mode === 'BOUNTY' || mode === 'MYSTERY') return 'gold';
  return '';
}

/** Whole amounts read without cents, like the reference prize boxes ($100,000). */
const wholeMoney = (t: any, amount: number) => tournamentMoney(t,amount).replace(/\.00$/, '');

/** Satellites pay seats; Cash Chip events their chips; the rest their pool; a no-prize event a dash. */
function prizeLabel(t: any): string {
  const prize = prizeShown(t);
  if (prize.kind === 'ticket') return 'Ticket';
  if (prize.kind === 'chips') return cashChips(prize.amount);
  if (prize.kind === 'money') return wholeMoney(t,prize.amount);
  return '—';
}

const startLabel = (iso: string) => new Date(iso).toLocaleString(appLocale(), { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

function EventRow({ t, now, joined, onOpen }: { t: any; joined: boolean; now: number; onOpen: (card: HTMLElement) => void }) {
  const bounties = bountyFund(t);
  const clock = eventClock(t, now);
  const band = buyinBandOf(t);
  const tone = bannerTone(t);
  const completed = t.status === 'completed';
  return (
    <button type="button" className={'me-row tone-' + clock.tone} onClick={(event) => onOpen(event.currentTarget)}>
      <BrowserSurface panel />
      <span className={'me-clock' + (completed ? ' me-clock-completed' : '')}>
        {completed ? <>
          <img src="/assets/ui/emblems/emblem-trophy.webp" alt="" />
          <b>Completed</b>
        </> : <>
          <b>{joined && (clock.value || t.status === 'running') ? 'Registered' : t.status === 'running' ? 'Running' : clock.label}</b>
          {t.status === 'running' ? <><strong className="me-clock-live">Live</strong><LateRegistrationClock t={t}/></> : clock.value
            ? <><small>{clock.caption}</small><strong className={clock.value.includes('h') ? 'long' : ''}>{clock.value}</strong></>
            : <strong className="me-clock-idle">{clock.tone === 'run' ? 'Live' : '—'}</strong>}
        </>}
      </span>
      <span className={'me-title' + (tone ? ' banner banner-' + tone : '')}>{playName(t.name)}</span>
      <span className="me-info">
        <span className="me-meta me-when"><span className="sr-only">Starts: </span>{startLabel(t.start_at)}</span>
        <span className="me-meta">{band === 'qualification' ? 'By qualification' : <>
          Buy-in: {band === 'free' ? 'Freeroll' : t.chip_economy ? cashChips(t.buyin + t.fee) : wholeMoney(t, t.buyin + t.fee)}
        </>}</span>
        <span className="me-entrants"><NavGlyph name="people" size={16} />{fieldLabel({ entrants: t.flipEntries?.players ?? t.entrants, bots: t.bots })}</span>
        {tournamentFormatBadges(t, 2).length > 0 && (
          <span className="me-badges">
            {tournamentFormatBadges(t, 2).map((b) => (
              <span key={b.key} className={'tref-badge tone-' + b.tone}>{b.label}</span>
            ))}
          </span>
        )}
      </span>
      {t.phase_type === 'day1' && t.status !== 'cancelled' ? <span className="me-prize"><small>Advance</small><b>Top {t.day1_advance_pct || 15}%</b></span> :
      <span className="me-prize"><small>Prize</small><b>{prizeLabel(t)}</b>{bounties > 0 && <small>+ {wholeMoney(t, bounties)} KO</small>}</span>}
    </button>
  );
}

/** Phone Events tab: hero, format tiles, search + filter toggles, category rail and countdown rows. */
export function MobileEvents({ list, registered, featured, heroArt, filters, onFilters, onReset, onOpen, emptyText }: Props) {
  const now = useNow();
  const orderedEvents = useMemo(() => mobileEventOrder(list), [list]);
  const [searchOpen, setSearchOpen] = useState(filters.search !== '');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = tournamentFilterCount(filters);
  const page = useRef<HTMLDivElement>(null);
  const stickyAnchor = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const [tapped, setTapped] = useState<string | null>(null);
  const [completedLimit, setCompletedLimit] = useState(COMPLETED_INITIAL);
  useEffect(() => { setCompletedLimit(COMPLETED_INITIAL); }, [filters]);

  // The title row pins under the top bar once the hero and tiles scroll away. The bar has one fixed height and
  // only cross-fades between the title and an inline Search field, so sticking never moves the content.
  useEffect(() => {
    const root = page.current;
    const anchor = stickyAnchor.current;
    if (!root || !anchor) return undefined;
    let frame = 0;
    // The header is stuck once its anchor, which never sticks, has passed the top of the page.
    const pin = () => {
      const next = anchor.getBoundingClientRect().top < root.getBoundingClientRect().top + 1;
      setStuck((current) => (current === next ? current : next));
    };
    const paint = () => {
      frame = 0;
      const top = root.scrollTop;
      root.style.setProperty('--me-s', String(Math.min(320, top)));
      root.style.setProperty('--me-p', String(Math.min(1, Math.max(0, (top - 70) / 130))));
      pin();
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(paint); };
    // Scrolling covers jumps straight past the anchor. The observer covers layout above it
    // changing with no scroll, such as the Sunday Crown card appearing after its fetch.
    const watcher = new IntersectionObserver(pin, { root, rootMargin: '-1px 0px 0px 0px' });
    watcher.observe(anchor);
    paint();
    root.addEventListener('scroll', onScroll, { passive: true });
    return () => { watcher.disconnect(); root.removeEventListener('scroll', onScroll); cancelAnimationFrame(frame); };
  }, []);
  const isFreeOpen = (t: any) => buyinBandOf(t) === 'free' && registrationOpen(t, now);
  const joined = orderedEvents.find(t => registered.includes(t.id) && (t.status === 'registering' || t.status === 'running'));
  const promo = joined ?? orderedEvents.find((t) => isFreeOpen(t) && (Number(t.gtd) > 0 || Number(t.prizePool) > 0))
    ?? orderedEvents.find(isFreeOpen);
  const activeEvents = orderedEvents.filter((t) => t.status === 'running' || t.status === 'registering');
  const completedEvents = orderedEvents.filter((t) => t.status !== 'running' && t.status !== 'registering');
  const shownEvents = [...activeEvents, ...completedEvents.slice(0, completedLimit)];
  const hiddenCompleted = Math.max(0, completedEvents.length - completedLimit);

  return (
    <div className="me" ref={page}>
      {promo && <HeroCarousel>
        <button type="button" className="me-hero me-hero--promo" onClick={(event) => { setRevealOrigin(event.currentTarget); onOpen(promo); }}>
          <ProtectedImage className="me-hero-art" src={DAILY_FREEROLL_ART} alt="" />
          <i className="me-hero-glow" aria-hidden="true" />
          <span className="me-hero-sparks" aria-hidden="true">
            {HERO_SPARKS.map((spark, index) => (
              <i key={index} className="me-hero-spark" style={{ '--x': `${spark.x}%`, '--s': `${spark.size}px`, '--d': `${spark.dur}s`, '--delay': `${spark.delay}s`, '--dx': `${spark.drift}px` } as React.CSSProperties} />
            ))}
          </span>
          <span className="me-hero-copy">
            <small>{joined ? 'Registered' : 'Free entry'}</small>
            <b>{playName(promo.name)}</b>
            <span>{promo.status === 'running' ? (joined ? 'Live now' : 'Late registration') : startLabel(promo.start_at)}</span>
          </span>
        </button>
      </HeroCarousel>}

      <CrownSpotlight />
      <BeatBots />

      <div className="me-tiles">
        {FORMAT_TILES.map((tile) => (
          <button key={tile.key} type="button" className={'me-tile tone-' + tile.tone + (filters.category === tile.key ? ' on' : '')} onClick={() => { setTapped(tile.key); onFilters({ category: filters.category === tile.key ? 'all' : tile.key }); }}>
            <b>{tile.label}</b>
            <ProtectedImage className={'me-tile-emblem' + (tapped === tile.key ? ' flip' : '')} src={`/assets/ui/emblems/emblem-${tile.emblem}.webp`} alt="" onAnimationEnd={() => setTapped(null)} />
          </button>
        ))}
      </div>

      <div ref={stickyAnchor} aria-hidden="true" />
      <div className={'me-sticky' + (stuck ? ' is-stuck' : '')}>
      <header className="me-head">
        <h1>Upcoming Events</h1>
        <label className="me-search-inline">
          <NavGlyph name="search" size={20} />
          <input type="search" aria-label="Search tournaments" placeholder="Search" maxLength={TOURNAMENT_SEARCH_MAX} value={filters.search} tabIndex={stuck ? 0 : -1} onChange={(e) => onFilters({ search: e.target.value })} />
        </label>
        <button type="button" className={'me-tool me-tool-search' + (searchOpen ? ' on' : '')} aria-label="Search events" aria-pressed={searchOpen} onClick={() => setSearchOpen((v) => !v)}>
          <NavGlyph name="search" size={22} />
        </button>
        <button type="button" className={'me-tool' + (filtersOpen || activeFilters ? ' on' : '')} aria-label="Filter events" aria-pressed={filtersOpen} onClick={() => setFiltersOpen((v) => !v)}>
          <NavGlyph name="filter" size={22} />
          {activeFilters > 0 && <i>{activeFilters}</i>}
        </button>
      </header>

      {searchOpen && !stuck && (
        <input
          className="me-search"
          type="search"
          autoFocus
          aria-label="Search tournaments"
          placeholder="Search tournaments…"
          maxLength={TOURNAMENT_SEARCH_MAX}
          value={filters.search}
          onChange={(e) => onFilters({ search: e.target.value })}
        />
      )}
      <MobileFilterSheet open={filtersOpen} filters={filters} resultCount={list.length} onChange={onFilters} onReset={onReset} onClose={() => setFiltersOpen(false)} />

      </div>

      <TournamentCategoryRail active={filters.category} only={PHONE_CHIPS} onChange={(category) => onFilters({ category })} />

      <div className="me-list">
        {shownEvents.map((t) => <EventRow key={t.id} t={t} joined={registered.includes(t.id)} now={now} onOpen={(card) => { setRevealOrigin(card); onOpen(t); }} />)}
        {hiddenCompleted > 0 && (
          <button type="button" className="me-more" onClick={() => setCompletedLimit((n) => n + COMPLETED_STEP)}>
            Show more completed ({hiddenCompleted} left)
          </button>
        )}
        {!list.length && <p className="me-empty">{emptyText}</p>}
      </div>
    </div>
  );
}
