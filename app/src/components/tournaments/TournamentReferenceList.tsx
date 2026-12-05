import {LateRegistrationClock} from './LateRegistrationClock';
import React, { useMemo, useState } from 'react';
import { usesWholePlayChips, tournamentMoney, playMoney as money, playName } from '../../lib/tournamentMoney';
import { Countdown } from '../PageShell';
import { GAME_OPTIONS, phaseOf, PHASE_LABEL, SPEED_OPTIONS, type TournamentFilters } from '../../lib/tournamentFilters';
import { tournamentFormatBadges } from '../../lib/tournamentBadges';
import { cashChips } from '../../lib/organizer-chips-api';
import { setRevealOrigin } from '../../lib/revealOrigin';

const eventMoney = (t: any, amount: number) => t?.chip_economy ? cashChips(amount) : tournamentMoney(t, amount);
const prizePoolAmount = (t: any) => {
  if (t.prizePool != null) return t.prizePool;
  const bountyDeduction = (t.ruleset === 'play_short_deck_pko' || (t.payout_curve === 'gg' && (t.mode === 'BOUNTY' || t.mode === 'MYSTERY')))
    ? Math.min(Number(t.bounty) || Math.floor((Number(t.buyin) || 0) / 2), Number(t.buyin) || 0)
    : 0;
  return Math.max(Number(t.gtd) || 0, (Number(t.entrants) || 0) * Math.max(0, (Number(t.buyin) || 0) - bountyDeduction));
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
  const phase = phaseOf(t, now);
  if (phase === 'running') return 'Running';
  if (phase === 'late') return 'Late Reg.';
  if (phase === 'completed') return 'Finished';
  return 'Standby';
};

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
  const now = Date.now();
  const selected = useMemo(() => list.find((t) => t.id === selectedId) || list[0] || null, [list, selectedId]);
  const pko = selected?.ruleset === 'play_short_deck_pko';
  const entryClosed = pko && (!['registering','running'].includes(selected.status) || now >= (selected.registration_closed_at || Date.parse(selected.start_at) + selected.late_reg * 60000));
  const isReg = selected ? registered.includes(selected.id) : false;
  const totalGtd = list.filter((t) => !t.chip_economy).reduce((n, t) => n + (t.gtd || 0) * (usesWholePlayChips(t) ? 100 : 1), 0);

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
            <span>Event Name</span>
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

          <div className="tref-rows">
            {list.map((t) => {
              const phase = phaseOf(t, now);
              const reg = registered.includes(t.id);
              const rowSelected = selected?.id === t.id;
              return (
                <div
                  key={t.id}
                  className={'tref-row phase-' + phase + (rowSelected ? ' on' : '') + ' mode-' + String(t.mode || 'standard').toLowerCase()}
                  onClick={() => { setSelectedId(t.id); setPanel('details'); }}
                  onDoubleClick={(event) => { setRevealOrigin(event.currentTarget); onLobby(t); }}
                >
                  <div className="tref-start">
                    <b>{statusText(t, now)}</b>
                    <LateRegistrationClock t={t}/>
                    <small>{phase === 'registering' ? <Countdown to={t.start_at} /> : new Date(t.start_at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</small>
                  </div>
                  <div className="tref-name">
                    <span className={'tref-dot ' + (String(t.mode).toLowerCase() === 'bounty' ? 'gold' : String(t.mode).toLowerCase() === 'mystery' ? 'purple' : 'green')} aria-hidden="true" />
                    <div className="tref-name-stack">
                      <div className="tref-name-line">
                        <b>{playName(t.name)}</b>
                        {reg && <em>Registered</em>}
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
                  <div className="tref-buyin">{t.buyin === 0 ? 'Freeroll' : eventMoney(t, t.buyin + t.fee)}</div>
                  <div className="tref-players">{(t.flipEntries?.players ?? t.entrants ?? 0).toLocaleString()}</div>
                  <div className="tref-prize">{eventMoney(t, prizePoolAmount(t))}</div>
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
            <div className="tref-kv"><span>Guarantees</span><b className="gold">{money(totalGtd, true)}</b></div>
            <div className="tref-kv"><span>Balance</span><b>{selected?.chip_economy ? 'See organizer wallet' : eventMoney(selected, usesWholePlayChips(selected) ? playBalance : balance)}</b></div>
          </div>

          <div className="tref-side-actions">
            <button type="button" className="tref-btn" disabled={!selected} onClick={(event) => { if (!selected) return; setRevealOrigin(event.currentTarget); onLobby(selected); }}>Tournament Lobby</button>
            {isReg ? (
              <button type="button" className="tref-btn primary" disabled={!selected || busy === selected.id} onClick={() => selected && onPlay(selected)}>Play</button>
            ) : (
              <button type="button" className="tref-btn primary" disabled={!selected || busy === selected?.id || entryClosed} onClick={() => selected && onRegister(selected)}>{entryClosed ? 'Reg. Closed' : 'Register'}</button>
            )}
          </div>
          </>)}

          {panel === 'details' && (
            selected ? (
              <div className="tref-detail">
                <div className="tref-detail-kicker">{String(selected.mode || 'STANDARD').replace(/_/g, ' ')} · {selected.format}</div>
                <h3>{playName(selected.name)}</h3>
                <div className="tref-detail-tags">
                  <span>#{String(selected.mode || 'standard').toLowerCase()}</span>
                  <span>#{String(selected.format || 'nlh').toLowerCase()}</span>
                  {selected.buyin === 0 && <span>#freeroll</span>}
                  {(selected.late_reg || 0) > 45 && <span>#late-reg</span>}
                </div>
                <div className="tref-detail-status">{statusText(selected, now)} · starts {new Date(selected.start_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}</div>
                <div className="tref-side-card">
                  <div className="tref-kv"><span>Buy-in</span><b>{selected.buyin === 0 ? 'Freeroll' : eventMoney(selected, selected.buyin + selected.fee)}</b></div>
                  {!selected.chip_economy && <div className="tref-kv"><span>Guarantee</span><b className="gold">{tournamentMoney(selected,selected.gtd || 0,true)}</b></div>}
                  <div className="tref-kv"><span>Prize pool</span><b>{eventMoney(selected, prizePoolAmount(selected))}</b></div>
                  {!selected.chip_economy && <div className="tref-kv"><span>Overlay</span><b>{tournamentMoney(selected,Math.max(0,(selected.gtd || 0) - (selected.entrants || 0) * (selected.buyin - (pko ? selected.bounty : 0))),true)}</b></div>}
                  <div className="tref-kv"><span>Players</span><b>{(selected.flipEntries?.players ?? selected.entrants ?? 0).toLocaleString()}</b></div>
                  <div className="tref-kv"><span>Starting stack</span><b>{(selected.starting_stack || 0).toLocaleString()} tournament chips</b></div>
                  <div className="tref-kv"><span>Blind interval</span><b>{selected.blind_speed || 0} min</b></div>
                  <div className="tref-kv"><span>{selected.ruleset === 'play_flip_go' ? 'Flight entry ends' : 'Late reg ends'}</span><b>{new Date(selected.entry_closes_at || selected.registration_closed_at || (new Date(selected.start_at).getTime() + (selected.late_reg || 0) * 60000)).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</b></div>
                </div>
                <div className="tref-side-actions">
                  {isReg ? (
                    <button type="button" className="tref-btn primary" disabled={busy === selected.id} onClick={() => onPlay(selected)}>Play</button>
                  ) : (
                    <button type="button" className="tref-btn primary" disabled={busy === selected.id || entryClosed} onClick={() => onRegister(selected)}>{entryClosed ? 'Reg. Closed' : 'Register'}</button>
                  )}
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
