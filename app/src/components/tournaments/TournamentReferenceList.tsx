import { fieldLabel } from '../../lib/fieldCount';
import { tableOpensFor } from '../../lib/tournamentSeat';
import {LateRegistrationClock} from './LateRegistrationClock';
import React, { useMemo, useState } from 'react';
import { usesWholePlayChips, tournamentMoney, playMoney, playName } from '../../lib/tournamentMoney';
import { Countdown } from '../PageShell';
import { buyinBandOf, GAME_OPTIONS, phaseOf, PHASE_LABEL, registrationFull, registrationOpen, scheduleLabel, SPEED_OPTIONS, type TournamentFilters } from '../../lib/tournamentFilters';
import { tournamentFormatBadges } from '../../lib/tournamentBadges';
import { cashChips } from '../../lib/organizer-chips-api';
import { bountyFund, advertisedGuarantee, emptyPrizePoolText, freerollWithoutPool, listedPrizePool } from '../../lib/tournamentPrizes';
import { setRevealOrigin } from '../../lib/revealOrigin';
import { appLocale } from '../../lib/appLocale';

const eventMoney = (t: any, amount: number) => t?.chip_economy ? cashChips(amount) : tournamentMoney(t, amount);
const prizePoolAmount = listedPrizePool;

/** A freeroll with no pool, or a paid event nobody has entered yet: the cell shows a dash, never a zero. */
const noPrizeYet = (t: any) => freerollWithoutPool(t, prizePoolAmount(t)) || emptyPrizePoolText(t, prizePoolAmount(t), String) !== null;

/** Headline events get the gold plaque row: a prize of 75,000 Play Money or more. */
const FEATURED_PRIZE = 75_000;
const isFeatured = (t: any) => !t.chip_economy
  && (usesWholePlayChips(t) ? prizePoolAmount(t) : prizePoolAmount(t) / 100) >= FEATURED_PRIZE;
/** Share of seats taken, 0-100, or null when the field has no cap. */
/** Desktop hover light: tells the row under the pointer where the pointer is, for its spotlight. */
const trackRowLight = (e: React.PointerEvent<HTMLDivElement>) => {
  const row = (e.target as HTMLElement).closest<HTMLElement>('.tref-row');
  if (row) row.style.setProperty('--mx', `${e.clientX - row.getBoundingClientRect().left}px`);
};
/** Seat-meter colour: green while seats are plentiful, gold past half, red when nearly full. */
const seatHeat = (fill: number) => (fill >= 85 ? 'high' : fill >= 50 ? 'mid' : 'low');
const seatFill = (t: any, players: number) => {
  const cap = Number(t.max_players) || 0;
  return cap > 0 ? Math.min(100, Math.round((players / cap) * 100)) : null;
};

const EMBLEM = '/assets/ui/emblems';

/** Series tabs: a 3D emblem (art 5) with a live label. */
const SERIES_TABS = [
  { key: 'all', label: 'All', emblem: 'trophy' },
  { key: 'wsop', label: 'Live', emblem: 'target' },
  { key: 'ggmasters', label: 'Freeroll', emblem: 'gift' },
  { key: 'mystery', label: 'Mystery', emblem: 'mystery' },
  { key: 'bounty', label: 'Bounty Hunters', emblem: 'target' },
  { key: 'rebuy', label: 'Rebuy & Re-Entry', emblem: 'crown' },
  { key: 'flip', label: 'Flip & Flipout', emblem: 'bolt' },
  { key: 'shootout', label: 'Shootout & N-Stack', emblem: 'trophy' },
  { key: 'phased', label: 'Phased', emblem: 'gift' },
  { key: 'sat', label: 'Satellites', emblem: 'crown' },
  { key: 'spin', label: 'SNG', emblem: 'wheel' },
];

/** Same names as the phone chips and tiles; keys are the real category keys. */
const CHIPS = [
  { key: 'all', label: 'All' },
  { key: 'wsop', label: 'Live' },
  { key: 'ggmasters', label: 'Freeroll' },
  { key: 'mystery', label: 'Mystery' },
  { key: 'bounty', label: 'Bounty Hunters' },
  { key: 'rebuy', label: 'Rebuy & Re-Entry' },
  { key: 'flip', label: 'Flip & Flipout' },
  { key: 'shootout', label: 'Shootout & N-Stack' },
  { key: 'phased', label: 'Phased' },
  { key: 'sat', label: 'Satellites' },
  { key: 'spin', label: 'SNG' },
];

const BUYIN_BANDS: { key: TournamentFilters['buyin']; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'free', label: 'Freeroll' },
  { key: 'micro', label: 'Low' },
  { key: 'low', label: 'Medium' },
  { key: 'mid', label: 'High' },
  { key: 'high', label: 'Super' },
];

const statusText = (t: any, now: number) => {
  const label = scheduleLabel(t, now);
  if (label) return label;
  const phase = phaseOf(t, now);
  if (phase === 'running') return 'Running';
  if (phase === 'late') return 'Late Reg.';
  if (phase === 'completed') return 'Finished';
  return 'Starts in';
};

export const deadlineText = (t: any) => {
  const deadline = new Date(t.entry_closes_at || t.registration_closed_at || (new Date(t.start_at).getTime() + (t.late_reg || 0) * 60000));
  const start = new Date(t.start_at);
  const options: Intl.DateTimeFormatOptions = deadline.toDateString() === start.toDateString()
    ? { hour: '2-digit', minute: '2-digit' }
    : { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' };
  return deadline.toLocaleString('en-GB', options);
};

/** The details view's countdown: time to the start, time left in late registration, or the state. */
/** The detail panel's pool: a short line while a paid event has collected nothing, as in the list, else the amount. */
function DetailPool({ t }: { t: any }) {
  const note = emptyPrizePoolText(t, prizePoolAmount(t), (amount) => eventMoney(t, amount));
  return note ? <span className="tref-detail-prize-note">{note}</span> : <b>{eventMoney(t, prizePoolAmount(t))}</b>;
}

function DetailClock({ t, phase, now }: { t: any; phase: string; now: number }) {
  const state = scheduleLabel(t, now);
  if (state) return <div className="tref-detail-clock"><small>Status</small><b>{state}</b></div>;
  const label = phase === 'registering' ? 'Starts in' : phase === 'late' ? 'Late reg ends in' : 'Status';
  const value = phase === 'registering' ? <Countdown to={t.start_at} />
    : phase === 'late' ? <LateRegistrationClock t={t} />
    : phase === 'running' ? 'Running' : 'Finished';
  return <div className="tref-detail-clock"><small>{label}</small><b>{value}</b></div>;
}

type Props = {
  list: readonly any[];
  registered: readonly string[];
  busy: string | null;
  filters: TournamentFilters;
  onChange: (patch: Partial<TournamentFilters>) => void;
  onReset: () => void;
  onLobby: (t: any) => void;
  onRegister: (t: any) => void;
  onPlay: (t: any) => void;
  balance: number;
  playBalance: number;
};

export function TournamentReferenceList({ list, registered, busy, filters, onChange, onReset, onLobby, onRegister, onPlay, balance, playBalance }: Props) {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<'filters' | 'details'>('filters');
  // Wake at the next start instead of re-rendering every row on each countdown tick.
  const [, wake] = useState(0);
  const now = Date.now();
  const nextStart = list.reduce((next, t) => {
    const start = Date.parse(t.start_at);
    return t.status === 'registering' && start > now ? Math.min(next, start) : next;
  }, Infinity);
  React.useEffect(() => {
    const delay = nextStart - Date.now();
    if (delay > 2_147_483_647) return;
    const timer = window.setTimeout(() => wake(n => n + 1), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [nextStart]);
  const selected = useMemo(() => list.find((t) => t.id === selectedId) || list[0] || null, [list, selectedId]);
  const flight = selected?.phase_type === 'day1' && selected.status !== 'cancelled';
  const finalDay = selected?.phase_type === 'final';
  const entryClosed = !!selected && !registrationOpen(selected, now);
  const isReg = selected ? registered.includes(selected.id) : false;
  // Play is refused until the table opens, so say the seat is booked instead.
  const tableOpen = !!selected && tableOpensFor(selected, now);
  const entryLabel = finalDay ? 'Qualify via Day 1' : selected && registrationFull(selected) ? 'Full' : entryClosed ? 'Reg. Closed'
    : selected?.entryTicket ? `Use ${selected.entryTicket.kind} ticket` : 'Register';
  const entryButton = isReg ? (
    <button type="button" className="tref-btn primary" disabled={!tableOpen || busy === selected?.id} onClick={() => selected && onPlay(selected)}>{tableOpen ? 'Play' : finalDay ? 'Qualified' : 'Registered'}</button>
  ) : (
    <button type="button" className="tref-btn primary" disabled={!selected || busy === selected?.id || entryClosed} onClick={() => selected && onRegister(selected)}>{entryLabel}</button>
  );
  const totalGtd = list.filter((t) => !t.chip_economy && t.phase_type !== 'day1').reduce((n, t) => n + advertisedGuarantee(t) * (usesWholePlayChips(t) ? 100 : 1), 0);

  return (
    <div className="tref">
      <nav className="tref-series" aria-label="Tournament series">
        {SERIES_TABS.map((tab) => (
          <button
            key={tab.key}
            type="button"
            className={'tref-series-tab' + (filters.category === tab.key ? ' on' : '')}
            onClick={() => onChange({ category: tab.key })}
          >
            <img src={`${EMBLEM}/emblem-${tab.emblem}.webp`} alt="" />
            <span className="tref-series-label">{tab.label}</span>
          </button>
        ))}
      </nav>

      <div className="tref-chips" role="tablist" aria-label="Tournament filters">
        {CHIPS.map((chip) => (
          <button
            key={chip.key}
            type="button"
            role="tab"
            aria-selected={filters.category === chip.key}
            className={'tref-chip' + (filters.category === chip.key ? ' on' : '')}
            onClick={() => onChange({ category: chip.key })}
          >{chip.label}</button>
        ))}
        <button type="button" className="tref-chip tref-chip-more" aria-label="More filters" onClick={() => onChange({ category: 'all' })}>›</button>
      </div>

      <div className="tref-body">
        <div className="tref-main">
          <div className="tref-head">
            <span>Start <i aria-hidden="true">▲</i></span>
            <span>Event Name <em className="tref-head-count" aria-label={`${list.length} events`}>{list.length}</em></span>
            <span>Buy-in</span>
            <span>Players</span>
            <span>Prize</span>
            <label className="tref-search">
              <input
                type="search"
                value={filters.search}
                maxLength={60}
                placeholder="Search tournaments and players"
                onChange={(e) => onChange({ search: e.target.value })}
                aria-label="Search tournaments"
              />
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
            </label>
          </div>

          <div className="tref-rows" tabIndex={0} role="group" aria-label="Tournaments" onPointerMove={trackRowLight}>
            {list.map((t) => {
              const phase = phaseOf(t, now);
              const band = buyinBandOf(t);
              const reg = registered.includes(t.id);
              const rowSelected = selected?.id === t.id;
              const players = t.flipEntries?.players ?? t.entrants ?? 0;
              const fill = seatFill(t, players);
              return (
                <div
                  key={t.id}
                  className={'tref-row phase-' + phase + (rowSelected ? ' on' : '') + (isFeatured(t) ? ' featured' : '') + ' mode-' + String(t.mode || 'standard').toLowerCase()}
                  onClick={() => { setSelectedId(t.id); setPanel('details'); }}
                  onDoubleClick={(event) => { setRevealOrigin(event.currentTarget); onLobby(t); }}
                >
                  <div className="tref-start">
                    <b>{statusText(t, now)}</b>
                    <LateRegistrationClock t={t}/>
                    <small>{phase === 'registering' && Date.parse(t.start_at) > now ? <Countdown to={t.start_at} /> : new Date(t.start_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</small>
                  </div>
                  <div className="tref-name">
                    <span className={'tref-dot ' + (String(t.mode).toLowerCase() === 'bounty' ? 'gold' : String(t.mode).toLowerCase() === 'mystery' ? 'purple' : 'green')} aria-hidden="true" />
                    <div className="tref-name-stack">
                      <div className="tref-name-line">
                        <b>{playName(t.name)}</b>
                        {reg && <em>{band === 'qualification' ? 'Qualified' : 'Registered'}</em>}
                      </div>
                      {tournamentFormatBadges(t, 3).length > 0 && (
                        <div className="tref-badges">
                          {tournamentFormatBadges(t, 3).map((b) => (
                            <span key={b.key} className={'tref-badge tone-' + b.tone}>{b.label}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className={'tref-buyin band-' + band} title={band === 'qualification' ? 'By qualification' : !Number(t.fee) ? undefined : `${eventMoney(t, t.buyin)} + ${eventMoney(t, t.fee)} fee`}>
                    {band === 'qualification' ? <span>Via Day 1</span> : band === 'free' ? <span className="tref-free">Freeroll</span> : <><i className="tref-chip-mark" aria-hidden="true" /><span>{eventMoney(t, t.buyin + t.fee)}</span></>}
                  </div>
                  <div className={'tref-players' + (players === 0 ? ' empty' : '')}>
                    <span className="tref-players-count">{fieldLabel({ entrants: players, bots: t.bots })}{Number(t.max_players) > 0 && <small>/{Number(t.max_players).toLocaleString(appLocale())}</small>}</span>
                    {fill != null && <i className={'tref-seat-fill heat-' + seatHeat(fill)} style={{ '--fill': fill + '%' } as React.CSSProperties} aria-hidden="true" />}
                  </div>
                  {t.phase_type === 'day1' && t.status !== 'cancelled' ? (
                    <div className="tref-prize"><span className="tref-prize-amount">Top {t.day1_advance_pct || 15}%</span><small>Advance</small></div>
                  ) : (
                    <div className={'tref-prize' + (prizePoolAmount(t) > 0 ? '' : ' empty')}>
                      <span className="tref-prize-amount">{noPrizeYet(t) ? '—' : eventMoney(t, prizePoolAmount(t))}</span>
                      {bountyFund(t) > 0 && <small>+ {eventMoney(t, bountyFund(t))} KO</small>}
                      {advertisedGuarantee(t) > 0 && <small className="tref-prize-gtd">{eventMoney(t, advertisedGuarantee(t))} GTD</small>}
                    </div>
                  )}
                </div>
              );
            })}
            {!list.length && <div className="tref-empty">No tournaments match these filters. <button type="button" onClick={onReset}>Reset</button></div>}
          </div>
        </div>

        <aside className="tref-side">
          <div className="tref-side-tabs" role="tablist" aria-label="Tournament panel">
            <button type="button" role="tab" aria-selected={panel === 'filters'} className={panel === 'filters' ? 'on' : ''} onClick={() => setPanel('filters')}>Filters</button>
            <button type="button" role="tab" aria-selected={panel === 'details'} className={panel === 'details' ? 'on' : ''} onClick={() => { if (!selected && list[0]) setSelectedId(list[0].id); setPanel('details'); }}>Details</button>
          </div>

          {panel === 'filters' && (<>
          <div className="tref-side-card">
            <div className="tref-side-title">Filter</div>
            <div className="tref-side-sub"><span>Buy-in</span><button type="button" onClick={onReset}>Reset</button></div>
            <div className="tref-band-grid">
              {BUYIN_BANDS.map((b) => (
                <button key={b.key} type="button" className={filters.buyin === b.key ? 'on' : ''} onClick={() => onChange({ buyin: b.key })}>{b.label}</button>
              ))}
            </div>
            <div className="tref-side-sub" style={{ marginTop: 10 }}><span>Game</span></div>
            <div className="tref-band-grid">
              {GAME_OPTIONS.map((g) => (
                <button key={g.value} type="button" className={filters.game === g.value ? 'on' : ''} onClick={() => onChange({ game: g.value })}>{g.label}</button>
              ))}
            </div>
            <div className="tref-side-sub" style={{ marginTop: 10 }}><span>Speed</span></div>
            <div className="tref-band-grid">
              {SPEED_OPTIONS.map((s) => (
                <button key={s.value} type="button" className={filters.speed === s.value ? 'on' : ''} onClick={() => onChange({ speed: s.value })}>{s.label}</button>
              ))}
            </div>
          </div>

          <div className="tref-side-card">
            <div className="tref-side-title">Summary</div>
            <div className="tref-kv"><span>Events</span><b>{list.length}</b></div>
            <div className="tref-kv"><span>Guarantees</span><b className="gold">{playMoney(totalGtd, true)}</b></div>
            <div className="tref-kv"><span>Balance</span><b>{selected?.chip_economy ? 'See organizer wallet' : eventMoney(selected, usesWholePlayChips(selected) ? playBalance : balance)}</b></div>
          </div>

          <div className="tref-side-actions">
            <button type="button" className="tref-btn" disabled={!selected} onClick={(event) => { if (!selected) return; setRevealOrigin(event.currentTarget); onLobby(selected); }}>Tournament Lobby</button>
            {entryButton}
          </div>
          </>)}

          {panel === 'details' && (
            selected ? (
              <div className={'tref-detail phase-' + phaseOf(selected, now)}>
                <div className="tref-detail-kicker">{String(selected.mode || 'STANDARD').replace(/_/g, ' ')} · {selected.format}</div>
                <h3>{playName(selected.name)}</h3>
                <div className="tref-detail-tags">
                  <span>#{String(selected.mode || 'standard').toLowerCase()}</span>
                  <span>#{String(selected.format || 'nlh').toLowerCase()}</span>
                  {buyinBandOf(selected) === 'free' && <span>#freeroll</span>}
                  {!finalDay && (selected.late_reg || 0) > 45 && <span>#late-reg</span>}
                </div>
                <div className="tref-detail-hero">
                  <DetailClock t={selected} phase={phaseOf(selected, now)} now={now} />
                  {flight && <div className="tref-detail-prize"><small>Advance to final</small><b>Top {selected.day1_advance_pct || 15}%</b></div>}
                  {!flight && !freerollWithoutPool(selected, prizePoolAmount(selected)) && <div className="tref-detail-prize">
                    <small>Prize pool</small>
                    <DetailPool t={selected} />
                    {bountyFund(selected) > 0 && <small>+ {eventMoney(selected, bountyFund(selected))} in bounties</small>}
                    {advertisedGuarantee(selected) > 0 && <em>{eventMoney(selected, advertisedGuarantee(selected))} guaranteed</em>}
                  </div>}
                </div>
                <div className="tref-detail-status">{statusText(selected, now)} · {new Date(selected.start_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                <div className="tref-side-card">
                  <div className="tref-kv"><span>{finalDay ? 'Entry' : 'Buy-in'}</span><b>{finalDay ? 'By qualification' : buyinBandOf(selected) === 'free' ? 'Freeroll' : eventMoney(selected, selected.buyin + selected.fee)}</b></div>
                  {!flight && !selected.chip_economy && <>
                    <div className="tref-kv"><span>Guarantee</span><b className="gold">{eventMoney(selected, advertisedGuarantee(selected))}</b></div>
                    <div className="tref-kv"><span>Overlay</span><b>{selected.overlay == null ? '—' : eventMoney(selected, selected.overlay)}</b></div>
                  </>}
                  <div className="tref-kv"><span>{finalDay ? 'Qualifiers' : 'Players'}</span><b>{fieldLabel({ entrants: selected.flipEntries?.players ?? selected.entrants, bots: selected.bots })}</b></div>
                  <div className="tref-kv"><span>Starting stack</span><b>{finalDay ? 'Carried from Day 1' : `${(selected.starting_stack || 0).toLocaleString(appLocale())} tournament chips`}</b></div>
                  <div className="tref-kv"><span>Blind interval</span><b>{selected.blind_speed || 0} min</b></div>
                  {!finalDay && (selected.late_reg > 0 || selected.entry_closes_at) && !['paused', 'cancelled'].includes(selected.status) && <div className="tref-kv"><span>{selected.ruleset === 'play_flip_go' ? 'Flight entry ends' : 'Late reg ends'}</span><b>{deadlineText(selected)}</b></div>}
                </div>
                <div className="tref-side-actions">
                  {entryButton}
                  <button type="button" className="tref-btn" onClick={(event) => { setRevealOrigin(event.currentTarget); onLobby(selected); }}>Full lobby</button>
                  <button type="button" className="tref-detail-back" onClick={() => setPanel('filters')}>← Back to filters</button>
                </div>
              </div>
            ) : (
              <div className="tref-side-card"><div className="tref-side-sub"><span>Pick an event to see its details.</span></div></div>
            )
          )}
        </aside>
      </div>
    </div>
  );
}
