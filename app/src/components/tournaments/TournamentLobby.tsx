import { levelText, lobbyBreak } from '../../lib/tournamentInfoBox';
import { lobbyChange } from '../../lib/tournamentRecovery';
import { bountyFund, listedPrizePool } from '../../lib/tournamentPrizes';
import { fieldLabel } from '../../lib/fieldCount';
import { FlightClock } from './FlightClock';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type TournamentDetail } from '../../lib/api';
import { eventPlayMoney, playMoney, playName } from '../../lib/tournamentMoney';
import { Countdown } from '../PageShell';
import { explainers, gameName, laterEdition, lobbyTheme, modeName, statusLabel } from '../../lib/tournamentLobby';
import { retainedDetail } from '../../lib/lobbyDetail';
import { cashChips } from '../../lib/organizer-chips-api';
import { formatRemaining, lateRegRings } from '../../lib/lateRegRings';
import { useParticleReveal } from '../../lib/useParticleReveal';
import { revealOriginRect } from '../../lib/revealOrigin';
import { registrationFull, registrationOpen } from '../../lib/tournamentFilters';
import { tableOpensFor } from '../../lib/tournamentSeat';
import {
  InfoPanel, InfoTip, PlayersPanel, PrizePanel, PropBetPanel, RulesPanel, SatellitesPanel, StructurePanel, TablesPanel,
} from './TournamentLobbyPanels';
import { appLocale } from '../../lib/appLocale';
import { advertisedGuarantee, advertisedPrizePool, emptyPrizePoolText, formatSatelliteTicket, freerollWithoutPool } from '../../lib/tournamentPrizes';

const REFRESH_MS = 10_000;
type LeftTab = 'rules' | 'satellites' | 'propbet';
type CentreTab = 'info' | 'structure' | 'prizes';
type RightTab = 'players' | 'tables';

type Props = {
  tournament: any;
  all: readonly any[];
  registered: boolean;
  busy: boolean;
  balance: number;
  meId?: number;
  onClose: () => void;
  onRegister: (current?: any) => void;
  /** Read-only flight statistics and Go standings (falls back to onRegister). */
  onFlights?: () => void;
  onUnregister: () => void;
  onPlay: () => void;
  onWatch: (tableId?: string, flipSession?: string) => void;
  onOpen: (t: any) => void;
  onPropBet: () => void;
  onError: (message: string) => void;
  onReconcile: (missing: boolean) => void;
};

function Tabs<K extends string>({ tabs, value, onChange, label }: { tabs: [K, string][]; value: K; onChange: (k: K) => void; label: string }) {
  return (
    <div className="tl-tabs" role="tablist" aria-label={label}>
      {tabs.map(([k, text]) => (
        <button key={k} type="button" role="tab" aria-selected={value === k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{text}</button>
      ))}
    </div>
  );
}

const RING_OUTER = 49;
const RING_INNER = 36;

/** One ring per hour of late registration left, each hour its own colour; the partial hour is the outermost arc. */
function LateRegRings({ endsAt }: { endsAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const remaining = endsAt - now;
  const rings = lateRegRings(remaining);
  const step = (RING_OUTER - RING_INNER) / Math.max(1, rings.length);
  return (
    <>
      <svg className="tl-ring-svg" viewBox="0 0 100 100" aria-hidden="true">
        {rings.map((ring, index) => {
          const radius = RING_OUTER - step * index - step / 2;
          const circumference = 2 * Math.PI * radius;
          return (
            <g key={ring.hour} transform="rotate(-90 50 50)">
              <circle cx="50" cy="50" r={radius} fill="none" stroke="rgba(255,255,255,.08)" strokeWidth={step - 1.2} />
              <circle cx="50" cy="50" r={radius} fill="none" stroke={ring.color} strokeWidth={step - 1.2} strokeLinecap="round"
                strokeDasharray={`${circumference * ring.fraction} ${circumference}`} />
            </g>
          );
        })}
      </svg>
      <span className="tl-ring-left" aria-label={`Late registration closes in ${formatRemaining(remaining)}`}>{formatRemaining(remaining)}</span>
    </>
  );
}

// Only shorten exact multiples so the clock never rounds a blind or ante.
function clockChips(value: number) {
  for (const [unit, suffix] of [[1e9, 'B'], [1e6, 'M']] as const) {
    if (value >= unit && value % unit === 0) return (value / unit).toLocaleString(appLocale()) + suffix;
  }
  return value.toLocaleString(appLocale());
}

function ClockRing({ t, d }: { t: any; d: TournamentDetail | null }) {
  const clock = d?.clock;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (t.status === 'paused' || t.status === 'cancelled' || (t.status === 'registering' && Date.parse(t.start_at) <= now)) {
    return <div className="tl-ring idle"><b>{statusLabel(t, d, now)}</b></div>;
  }
  const rest = lobbyBreak(d?.breaks, t.break_len_min ?? 5, now);
  const late = Boolean(d?.lateReg.open && d.lateReg.endsAt && !clock?.pausedAt && !rest?.active);
  if (t.status==='completed') return <div className="tl-finished-award" role="group" aria-label="Tournament finished">
    <span className="tl-finished-stars" aria-hidden="true">✦ ★ ✦</span><img src="/assets/ui/emblems/emblem-trophy.webp" alt=""/><strong>FINISHED</strong>
    {d?.champion ? <b className="tl-champion" translate="no">{d.champion.nick}</b> : <small>Final results</small>}
    {d?.finalBlinds && <small><span>Last blinds</span> {clockChips(d.finalBlinds.sb)}/{clockChips(d.finalBlinds.bb)}</small>}
  </div>;
  if (clock) {
    return (
      <div className={'tl-ring' + (late ? ' tl-ring--late' : '')} aria-label={`Level ${clock.level}`}>
        {late && <LateRegRings endsAt={d!.lateReg.endsAt!} />}
        <small>{d?.lateReg.open ? 'Late Reg.' : 'Level'}</small>
        <b>{clock.level}</b>
        <span>{clockChips(clock.sb)}/<wbr />{clockChips(clock.bb)}</span>
        {rest && !clock.pausedAt && <em>{rest.active ? 'Break ends' : 'Break in'} {formatRemaining(rest.at - now)}</em>}
        {clock.ante > 0 && <small>BB ante {clockChips(clock.ante)}</small>}
        {(clock.pausedAt || !rest?.active) && (clock.levelEndsAt || clock.handsToNextLevel) && (
          <em>{!clock.pausedAt && 'Next '}{levelText({ ...clock, nextBlindAt: clock.levelEndsAt }, now)}</em>
        )}
      </div>
    );
  }
  return (
    <div className="tl-ring idle">
      <small>{t.status === 'running' ? 'Live now' : 'Starts in'}</small>
      <b className="tl-ring-time"><Countdown to={t.start_at} /></b>
      {t.status === 'registering' && d?.breaks?.nextBreakAt && <em>First break in <Countdown to={new Date(d.breaks.nextBreakAt).toISOString()} /></em>}
      {d && <span>Level 1 · {d.structure[0].sb}/{d.structure[0].bb}</span>}
    </div>
  );
}

type FlipBooking = boolean | 'loading' | 'error';

/** Polls whether the viewer can still book a Flip flight, so the entry button never opens an empty picker. */
function useFlipBookable(t: any, meId: number | undefined, registered: boolean, busy: boolean, active: boolean): FlipBooking {
  const [bookable, setBookable] = useState<FlipBooking>('loading');
  useEffect(() => {
    if (!active || !meId) return;
    let live = true;
    const load = () => api.flipFlights(t.id)
      .then((r) => { if (live) setBookable(r.flights.some((f) => f.open && !f.stacks)); })
      .catch(() => { if (live) setBookable('error'); });
    setBookable('loading'); void load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { live = false; window.clearInterval(timer); };
  }, [active, meId, t.id, t.entrants, registered, busy]);
  return bookable;
}

function flipRegisterLabel(meId: number | undefined, bookable: FlipBooking, registered: boolean): string {
  if (!meId) return 'Sign in to register';
  if (bookable === 'loading') return 'Checking available flights…';
  if (bookable === 'error') return 'Could not load flights';
  if (!bookable) return 'No available flights';
  return registered ? 'Enter another flight' : 'Register · Choose flights';
}

// setTimeout overflows past ~24.8 days; a longer wait simply re-arms on the next render.
const MAX_TIMER_MS = 2_000_000_000;

export function ActionButton({ t, d, meId, registered, busy, onRegister, onUnregister, onPlay, onWatch, onFlights }: Pick<Props, 'meId' | 'registered' | 'busy' | 'onRegister' | 'onUnregister' | 'onPlay' | 'onWatch' | 'onFlights'> & { t: any; d: TournamentDetail | null }) {
  const flipEvent = t.ruleset === 'play_flip_go' && !t.chip_economy;
  const flipLive = flipEvent && ['registering', 'running'].includes(t.status);
  const bookable = useFlipBookable(t, meId, registered, busy, flipLive);
  // Wake at the cancellation deadline and table opening, even between list polls.
  const [tick, setTick] = useState(0);
  const start = Date.parse(t.start_at);
  const cutoff = Number(t.unreg_cutoff_min) > 0 ? start - t.unreg_cutoff_min * 60_000 : NaN;
  const now = Date.now();
  const locked = now > cutoff;
  const nextChange = cutoff >= now ? cutoff + 1 : start;
  useEffect(() => {
    if (!registered || t.status !== 'registering' || !(nextChange > now)) return;
    const wait = Math.max(0, nextChange - Date.now());
    const timer = window.setTimeout(() => setTick(n => n + 1), Math.min(wait, MAX_TIMER_MS));
    return () => window.clearTimeout(timer);
  }, [registered, t.status, nextChange, tick]);
  const cancel = registered && t.status === 'registering' && t.phase_type !== 'final' && <>
    <button type="button" className="tl-btn ghost" disabled={busy || locked} onClick={onUnregister}>
      {flipLive ? 'Cancel registration' : 'Unregister'}
    </button>
    {locked && <small role="status">Cancellation closed {t.unreg_cutoff_min} min before the start.</small>}
  </>;
  const openFlights = onFlights ?? onRegister;
  if (t.status === 'completed') return flipEvent
    ? <button type="button" className="tl-btn ghost flight-results" disabled={busy} onClick={openFlights}>Flights &amp; Go standings</button>
    : <button type="button" className="tl-btn" disabled>Finished</button>;
  if (flipLive) {
    const standings = !!meId && t.status === 'running' && d?.lateReg.open === false && bookable !== true;
    return <div className="tl-actions">
      {standings
        ? <button className="tl-btn reg" disabled={busy} onClick={openFlights}>Flights &amp; Go standings</button>
        : <button className="tl-btn reg" disabled={busy || (!!meId && bookable !== true)} onClick={onRegister}>{flipRegisterLabel(meId, bookable, registered)}</button>}
      {t.status==='running' && <button className="tl-btn ghost" disabled={busy} onClick={()=>onWatch()}>{meId ? 'Watch' : 'Sign in to watch'}</button>}
      {registered && t.status === 'running' && <button className="tl-btn go" disabled={busy} onClick={onPlay}>Play</button>}
      {cancel}
    </div>;
  }
  if (registered) {
    return (
      <div className="tl-actions">
        {cancel}
        {tableOpensFor(t) && <button type="button" className="tl-btn go" disabled={busy} onClick={onPlay}>{t.status === 'running' ? 'Go to Table' : 'Open Table'}</button>}
      </div>
    );
  }
  if (t.phase_type === 'final') {
    return (
      <div className="tl-actions">
        {t.status === 'running' && <button type="button" className="tl-btn ghost" disabled={busy} onClick={() => onWatch()}>Watch</button>}
        <button type="button" className="tl-btn reg" disabled>Qualify via Day 1</button>
      </div>
    );
  }
  const exhausted = t.reentry?.remaining === 0;
  const entryLabel = t.reentry || t.myEntries ? 'Re-enter' : 'Register';
  const remaining = t.reentry?.remaining;
  const open = d ? d.lateReg.open : registrationOpen(t, now);
  // The server counts players, not entries: re-entries use no extra seat.
  const full = d ? d.lateReg.full : registrationFull(t);
  return (
    <div className="tl-actions">
      {t.status === 'running' && <button type="button" className="tl-btn ghost" disabled={busy} onClick={() => onWatch()}>{meId ? 'Watch' : 'Sign in to watch'}</button>}
      <button type="button" className="tl-btn reg" disabled={busy || !open || full || exhausted} onClick={onRegister}>
        {exhausted ? (t.reentry_max ? 'No re-entries left' : 'Eliminated') : full ? 'Full' : !open ? 'Reg. Closed' : t.entryTicket ? `Use ${t.entryTicket.kind} ticket` : `${entryLabel} · ${t.buyin + t.fee ? (t.chip_economy ? cashChips(t.buyin + t.fee) : eventPlayMoney(t, t.buyin + t.fee)) : 'Free'}`}
        {!exhausted && open && !full && remaining > 0 && ` · ${remaining} left`}
      </button>
    </div>
  );
}

export function TournamentLobby(props: Props) {
  const { tournament: t, onError } = props;
  const [open, setOpen] = useState(true);
  const rootRef = useRef<HTMLDivElement>(null);
  const windowRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const finish = props.onClose;
  const onClose = () => setOpen(false);
  useParticleReveal(open, true, { root: rootRef, node: windowRef, canvas: canvasRef }, finish, revealOriginRect);
  const [d, setD] = useState<TournamentDetail | null>(null);
  // The registration deadline can fall between polls. Also close late responses
  // that were captured while entry was still possible.
  useEffect(() => {
    const end = d?.lateReg.endsAt;
    if (!d?.lateReg.open || !end || end - Date.now() > 2_147_483_647) return;
    const timer = window.setTimeout(() => {
      setD(current => current === d ? { ...d, lateReg: { ...d.lateReg, open: false } } : current);
    }, Math.max(0, end - Date.now()));
    return () => window.clearTimeout(timer);
  }, [d]);
  const [left, setLeft] = useState<LeftTab>('rules');
  const [centre, setCentre] = useState<CentreTab>('info');
  const [right, setRight] = useState<RightTab>('players');
  const [query, setQuery] = useState('');
  const [playerPages,setPlayerPages]=useState(1);
  const [loadingPlayers,setLoadingPlayers]=useState(false);
  const morePlayersRef=useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const errorRef = useRef(onError);
  errorRef.current = onError;
  const reconcile = useRef(props.onReconcile);
  reconcile.current = props.onReconcile;
  const previous = useRef(t);


  useEffect(() => {
    let cancelled = false;
    let latest=0;
    const load = () => {
      const request=++latest;
      let settled=false;
      setLoadingPlayers(true);
      return Promise.all(Array.from({length:playerPages},(_,page)=>api.tournament(t.id,{offset:page*100,limit:100,search:query})))
        .then((pages) => {
          if(cancelled || request!==latest)return;
          // Never combine ranks captured on different sides of a live hand.
          // The regular refresh retries a changed roster without adding pages.
          if(pages.some(p=>p.playersPage?.snapshot!==pages[0].playersPage?.snapshot))return;
          // The server's order stands: a satellite's qualifiers have no rank and still come first.
          const players=[...new Map(pages.flatMap(p=>p.players).map(p=>[p.id,p])).values()];
          settled=true;
          const current = pages[0].tournament;
          if (previous.current.id === current.id && lobbyChange(previous.current, current)) reconcile.current(false);
          previous.current = current;
          setD({...pages[0],players});
        })
        .catch((e) => {
          settled=true;
          if (!cancelled && request===latest) {
            // A cancelled/deleted event can disappear between list and detail polls.
            // Do not keep rendering the last successful snapshot as if it were live.
            if (e?.status === 404) { reconcile.current(true); return; }
            errorRef.current(e.message || 'Could not load the tournament');
          }
        })
        .finally(()=>{if(!cancelled && request===latest && settled)setLoadingPlayers(false);});
    };
    setD((previous) => retainedDetail(previous, t));
    load();
    const timer = window.setInterval(load, REFRESH_MS);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [t.id, t.status, t.entrants, props.registered,query,playerPages]);

  useEffect(()=>{setQuery('');setPlayerPages(1);},[t.id]);
  const morePlayers=!!d?.playersPage && d.players.length<d.playersPage.matched;
  useEffect(()=>{
    const node=morePlayersRef.current;
    if(!node || !morePlayers || loadingPlayers || right!=='players')return;
    const observer=new IntersectionObserver(entries=>{
      if(entries.some(e=>e.isIntersecting))setPlayerPages(p=>p+1);
    });
    observer.observe(node);
    return ()=>observer.disconnect();
  },[morePlayers,loadingPlayers,right,d?.players.length]);

  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const live = d?.tournament ?? t;
  const [, wakeAtStart] = useState(0);
  useEffect(() => {
    const delay = Date.parse(live.start_at) - Date.now();
    if (live.status !== 'registering' || !(delay > 0) || delay > MAX_TIMER_MS) return;
    const timer = window.setTimeout(() => wakeAtStart(n => n + 1), delay);
    return () => window.clearTimeout(timer);
  }, [live.start_at, live.status]);
  const satelliteTarget = live.mode === 'SATELLITE' && live.target_tournament_id
    ? props.all.find((x: any) => x.id === live.target_tournament_id)
    : null;
  const later = laterEdition(live, satelliteTarget);
  const ex = explainers(live, d, satelliteTarget?.name, later);
  const modeTip = t.mode === 'BOUNTY' ? ex.bounty : t.mode === 'MYSTERY' ? ex.mystery : t.mode === 'FLIP' ? ex.flip : t.mode === 'SATELLITE' ? ex.satellite : null;
  const chipEvent = Boolean(live.chip_economy || t.chip_economy);
  const financial = (amount: number) => chipEvent ? cashChips(amount) : eventPlayMoney(live, amount);
  const goPending=live.flipEntries && live.flipEntries.goQualifiers==null;
  const finalDay = live.phase_type === 'final';
  const flight = live.phase_type === 'day1' && live.status !== 'cancelled';
  const field=live.flipEntries?.goQualifiers ?? live.flipEntries?.players ?? live.entrants;
  const left_ = live.status === 'running' && d?.playersLeft ? `${d.playersLeft.toLocaleString(appLocale())} / ${Number(field).toLocaleString(appLocale())}` : fieldLabel({ entrants: field, bots: live.bots });
  const cancelled = live.status === 'cancelled';
  const guarantee = advertisedGuarantee(live);
  const bounties = bountyFund(live);
  const pool = advertisedPrizePool(live, d?.prizePool ?? (bounties ? listedPrizePool(live) : chipEvent ? Number(live.entrants || 0) * Number(live.buyin || 0) : Math.max(live.gtd || 0, 0)));
  const emptyPool = emptyPrizePoolText(live, pool, financial);

  // Portalled to <body> so it sits above the desktop page shell and the phone shell alike.
  return createPortal(
    <div ref={rootRef} className="modal-backdrop tl-backdrop" role="presentation" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <canvas ref={canvasRef} className="tl-particles" aria-hidden="true" />
      <div ref={windowRef} style={{ opacity: 0 }} className={`tl-window tl-${lobbyTheme(t)}`} role="dialog" aria-modal="true" aria-label={`${playName(t.name)} lobby`}>
        <header className="tl-head">
          <div className="tl-title">
            <span className="tl-status">{statusLabel(live, d)}</span>
            <h2>{playName(t.name)}</h2>
            <p>{gameName(t)} · {modeName(t)}{modeTip && <InfoTip explain={modeTip} />}</p>
            {goPending && live.flightClock && <FlightClock flights={live.flightClock} goAt={live.go_starts_at} />}
            <ActionButton {...props} onRegister={() => props.onRegister(live)} t={live} d={d} />
          </div>
          <div className="tl-pool">
            {flight ? <><small>Advance to final</small><b>Top {live.day1_advance_pct || 15}%</b></>
              : live.mode === 'SATELLITE' && !cancelled ? <><small>Prize Pool</small><b>{formatSatelliteTicket(live.ticket, satelliteTarget?.name)}</b>{later && <small>Later edition</small>}</>
              : !freerollWithoutPool(live, pool) && <><small>Prize Pool</small>{emptyPool ? <small>{emptyPool}</small> : <b>{financial(pool)}</b>}</>}
            {bounties > 0 && <small>+ {financial(bounties)} in bounties</small>}
            <dl>
              <div><dt>{finalDay ? 'Entry' : 'Buy-in'}</dt><dd>{finalDay ? 'By qualification' : live.buyin + live.fee ? financial(live.buyin + live.fee) : 'Freeroll'}</dd></div>
              {!chipEvent && <div><dt>{flight ? 'Final guarantee' : 'Guaranteed'}</dt><dd>{guarantee ? financial(guarantee) : '—'}</dd></div>}
            </dl>
          </div>
          <ClockRing t={live} d={d} />
          <dl className="tl-stats">
            <div><dt>{live.flipEntries?.goQualifiers!=null?'Go qualifiers':'Players'}</dt><dd>{left_}</dd></div>
            <div><dt>Starting Stack</dt><dd>{finalDay ? 'Carried from Day 1' : `${Number(live.starting_stack).toLocaleString(appLocale())} tournament chips`}</dd></div>
            <div><dt>Largest Stack</dt><dd>{!goPending && d?.stacks ? d.stacks.largest.toLocaleString(appLocale()) : '—'}</dd></div>
            <div><dt>Average Stack</dt><dd>{!goPending && d?.stacks ? d.stacks.average.toLocaleString(appLocale()) : '—'}</dd></div>
          </dl>
          <button ref={closeRef} type="button" className="tl-x" aria-label="Close lobby" onClick={onClose}>✕</button>
        </header>

        <div className="tl-body">
          <section className="tl-col tl-left">
            <Tabs label="Tournament extras" value={left} onChange={setLeft} tabs={[['rules', 'Rules'], ['satellites', 'Satellites'], ['propbet', 'Prop Bet']]} />
            <div className="tl-pane">
              {left === 'rules' && <RulesPanel t={t} />}
              {left === 'satellites' && <SatellitesPanel t={live} all={props.all} onOpen={props.onOpen} />}
              {left === 'propbet' && <PropBetPanel registered={props.registered} startsAt={Date.parse(t.start_at)} onCreate={props.onPropBet} />}
            </div>
          </section>
          <section className="tl-col tl-centre">
            <Tabs label="Tournament details" value={centre} onChange={setCentre} tabs={[['info', 'Info'], ['structure', 'Structure'], ['prizes', 'Prize Pool']]} />
            <div className="tl-pane">
              {centre === 'info' && <InfoPanel t={live} later={later} d={d} meId={props.meId} targetName={satelliteTarget?.name} />}
              {centre === 'structure' && <StructurePanel d={d} />}
              {centre === 'prizes' && <PrizePanel d={d} chipEconomy={chipEvent} targetName={satelliteTarget?.name} />}
            </div>
          </section>
          <section className="tl-col tl-right">
            <Tabs label="Field" value={right} onChange={setRight} tabs={[['players', 'Players'], ['tables', 'Tables']]} />
            {right === 'players' && <input className="tl-search" type="search" placeholder="Search players" aria-label="Search players" value={query} onChange={(e) => {setQuery(e.target.value);setPlayerPages(1);}} />}
            <div className="tl-pane">
              {right === 'players' && <PlayersPanel t={live} d={d} meId={props.meId} query={query} targetName={satelliteTarget?.name} />}
              {right === 'players' && morePlayers && <div ref={morePlayersRef} role="status">Loading more players…</div>}
              {right === 'tables' && <TablesPanel d={d} onWatch={(id,session) => props.onWatch(id,session)} />}
            </div>
          </section>
        </div>
        <footer className="tl-foot"><span>Balance: <b>{financial(props.balance)}</b></span><span>{chipEvent ? 'Organizer-scoped Cash Chips' : 'Play money only · no cash value'}</span></footer>
      </div>
    </div>,
    document.body,
  );
}
