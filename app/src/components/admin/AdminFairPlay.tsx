// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useState } from 'react';
import { adminControlApi, type FairCase, type FairSignal, type NewCase } from '../../lib/admin-control-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { AdminCase, DECISIONS } from './AdminCase';
import { LoadState } from './LoadState';
import { SanctionCard } from './SanctionCard';
import { SIGNAL_TITLES, SignalFacts, signalPlayers } from './SignalFacts';
import '../../admin-control.css';

type Props = { caseId: number | null; onCase: (id: number | null) => void; onOpenCase: (body: NewCase) => Promise<void>; onHand: (id: string) => void; onPlayer: (id: number) => void; onChanged: () => void };

function CaseRow({ found, players, onOpen }: { found: FairCase & { items: number }; players: string; onOpen: () => void }) {
  return (
    <li><button type="button" onClick={onOpen}>
      <b translate="no">{found.title}</b> {found.status === 'open' ? <span className="own-badge warn">Open</span> : <span className="own-badge">{DECISIONS[found.decision!]}</span>}
      <span className="muted small" translate="no">{players}</span><span className="muted small">{fmtLocalDate(found.closed_at ?? found.created_at)}</span>
    </button></li>
  );
}

function NewCaseForm({ onOpenCase }: Pick<Props, 'onOpenCase'>) {
  const { toast } = useApp();
  const [title, setTitle] = useState('');
  const [players, setPlayers] = useState('');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const ids = players.split(/[\s,#]+/).filter(Boolean).map(Number);
    if (!ids.length || ids.some((id) => !Number.isSafeInteger(id) || id <= 0)) { toast({ kind: 'error', title: 'Enter player numbers, for example 12, 45' }); return; }
    void onOpenCase({ title, players: ids });
  };
  return (
    <details className="own-card"><summary>Open a new case</summary>
      <form className="control-form" onSubmit={submit}>
        <div className="own-form-grid">
          <label className="own-field"><span>Title</span><input required minLength={3} maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></label>
          <label className="own-field"><span>Player numbers</span><input required placeholder="12, 45" value={players} onChange={(e) => setPlayers(e.target.value)} /></label>
        </div>
        <button className="btn btn-gold btn-sm">Open case</button>
      </form>
    </details>
  );
}

/** Admin console "Fair play": what to look at, what players appealed, and every case. */
export function AdminFairPlay({ caseId, onCase, onOpenCase, onHand, onPlayer, onChanged }: Props) {
  const { toast } = useApp();
  const { data, error, reload } = useLoaded(adminControlApi.fairPlay);
  const [isBusy, setBusy] = useState(false);
  const act = async (title: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); } catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); }
    await reload(); onChanged(); setBusy(false);
  };
  if (caseId !== null) return <AdminCase key={caseId} id={caseId} onBack={() => { onCase(null); void reload(); onChanged(); }} onHand={onHand} onPlayer={onPlayer} />;

  const names = data?.names ?? {};
  const nick = (id: number) => names[id] ?? `#${id}`;
  const openFrom = (signal: FairSignal) => void onOpenCase({ title: signalPlayers(signal).map(nick).join(' · '), signalId: signal.id });
  return (
    <>
      <div className="own-header">
        <div>
          <h2 className="admin-title">Fair play</h2>
          <p className="own-sub">Every hour the hands of the last 7 days are checked. A signal is not proof: look at the hands before you decide.</p>
          {data?.lastScan && <p className="own-sub"><span>Last check</span>: {fmtLocalDate(data.lastScan.at)} · <span>Hands</span>: {data.lastScan.hands.toLocaleString(appLocale())}</p>}
        </div>
        <button type="button" className="btn btn-gold btn-sm" disabled={isBusy} onClick={() => void act('Hands checked', adminControlApi.scan)}>{isBusy ? 'Please wait…' : 'Check now'}</button>
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data && (
        <>
          {data.appeals.length > 0 && <section className="control-block" aria-labelledby="fair-appeals"><h3 id="fair-appeals">Appeals waiting for an answer <small>{data.appeals.length}</small></h3>
            <ul className="control-facts">{data.appeals.map((sanction) => <SanctionCard key={sanction.id} sanction={sanction} onPlayer={onPlayer} onChanged={() => { void reload(); onChanged(); }} />)}</ul></section>}
          <section className="control-block" aria-labelledby="fair-signals"><h3 id="fair-signals">Signals <small>{data.signals.length}</small></h3>
            {data.signals.length === 0 && <p className="muted">Nothing stands out.</p>}
            <div className="signal-list">{data.signals.map((signal) => (
              <article key={signal.id} className={`own-card${signal.strength > 1 ? ' is-strong' : ''}`} aria-label={SIGNAL_TITLES[signal.kind]}>
                <h4>{SIGNAL_TITLES[signal.kind]}</h4>
                <SignalFacts signal={signal} names={names} onHand={onHand} onPlayer={onPlayer} />
                <div className="own-actions">
                  <button type="button" className="btn btn-gold btn-sm" disabled={isBusy} onClick={() => openFrom(signal)}>Open a case</button>
                  <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => void act('Signal cleared', () => adminControlApi.clearSignal(signal.id))}>Nothing wrong</button>
                </div>
              </article>
            ))}</div></section>
          <section className="control-block" aria-labelledby="fair-cases"><h3 id="fair-cases">Cases <small>{data.cases.length}</small></h3>
            <NewCaseForm onOpenCase={onOpenCase} />
            <ul className="control-list">{data.cases.map((found) => <CaseRow key={found.id} found={found} players={found.players.map(nick).join(' · ')} onOpen={() => onCase(found.id)} />)}</ul></section>
        </>
      )}
    </>
  );
}
