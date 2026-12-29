// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useCallback, useState } from 'react';
import { adminControlApi, type CaseItem, type Decision, type Names, type SanctionAction } from '../../lib/admin-control-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { LoadState } from './LoadState';
import { SanctionCard } from './SanctionCard';
import { SanctionDialog } from './SanctionDialog';
import { SIGNAL_TITLES, SignalFacts } from './SignalFacts';

export const DECISIONS: Record<Decision, string> = { no_action: 'Nothing wrong', warned: 'Warned', banned: 'Banned', other: 'Another decision' };
type Open = { onHand: (id: string) => void; onPlayer: (id: number) => void };

function Item({ item, names, onHand, onPlayer }: { item: CaseItem; names: Names } & Open) {
  const nick = (id: number) => names[id] ?? `#${id}`;
  if (item.kind === 'note') return <p translate="no" className="case-note">{item.text}</p>;
  if (item.kind === 'hand') return <button type="button" className="ma-text-button" onClick={() => onHand(item.ref)}>Open hand</button>;
  if (item.kind === 'signal') return item.signal ? <><b>{SIGNAL_TITLES[item.signal.kind]}</b><SignalFacts signal={item.signal} names={names} onHand={onHand} onPlayer={onPlayer} /></> : null;
  if (!item.report) return <span>This report was deleted.</span>;
  const { reporter_id, target_id, reason, detail } = item.report;
  return <p><b translate="no">{nick(reporter_id)}</b> <span>reported</span> <b translate="no">{nick(target_id)}</b>: <span translate="no">{reason} {detail}</span></p>;
}

/** One case: its players, evidence, notes and decision. */
export function AdminCase({ id, onBack, onHand, onPlayer }: { id: number; onBack: () => void } & Open) {
  const { toast } = useApp();
  const { data, error, reload } = useLoaded(useCallback(() => adminControlApi.case(id), [id]));
  const [add, setAdd] = useState<{ kind: 'note' | 'player' | 'hand'; value: string }>({ kind: 'note', value: '' });
  const [decision, setDecision] = useState<Decision | ''>('');
  const [summary, setSummary] = useState('');
  const [sanction, setSanction] = useState<{ player: { id: number; nick: string }; action: SanctionAction } | null>(null);
  const [isBusy, setBusy] = useState(false);

  const act = async (title: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); return true; }
    catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); return false; }
    finally { await reload(); setBusy(false); }
  };
  const submitItem = async (event: FormEvent) => {
    event.preventDefault();
    const { kind, value } = add;
    if (await act('Added to the case', () => adminControlApi.addToCase(id, kind === 'note' ? { kind, text: value } : { kind, ref: value.replace(/^#/, '') }))) setAdd({ kind, value: '' });
  };
  const submitDecision = async (event: FormEvent) => {
    event.preventDefault();
    const isOpen = data?.case.status === 'open';
    if (await act(isOpen ? 'Case closed' : 'Case opened again', () => (isOpen ? adminControlApi.closeCase(id, decision as Decision, summary) : adminControlApi.reopenCase(id, summary)))) { setSummary(''); setDecision(''); }
  };

  const found = data?.case;
  const isOpen = found?.status === 'open';
  const players = data?.items.filter((item) => item.kind === 'player').map((item) => ({ id: Number(item.ref), nick: data.names[item.ref] ?? `#${item.ref}` })) ?? [];
  return (
    <>
      <div className="own-header"><div>
        <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>← Fair play</button>
        {found && <><h2 className="admin-title control-title"><span translate="no">{found.title}</span> {isOpen ? <span className="own-badge warn">Open</span> : <span className="own-badge">{DECISIONS[found.decision!]}</span>}</h2>
          <p className="own-sub"><span>Case</span> #{found.id} · <span translate="no">{found.created_by}</span> · {fmtLocalDate(found.created_at)}</p></>}
      </div></div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data && found && (
        <>
          {!isOpen && <p className="own-notice ok"><b>{DECISIONS[found.decision!]}</b> · <span translate="no">{found.summary}</span> · <span translate="no">{found.closed_by}</span> · {fmtLocalDate(found.closed_at)}</p>}
          <section className="control-block" aria-labelledby="case-players"><h3 id="case-players">Players</h3>
            <ul className="control-facts">{players.map((player) => <li key={player.id} className="case-player">
              <button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(player.id)}>{player.nick}</button>
              {isOpen && <span className="own-actions"><button type="button" className="btn btn-ghost btn-sm" onClick={() => setSanction({ player, action: 'warn' })}>Warn</button><button type="button" className="btn btn-red btn-sm" onClick={() => setSanction({ player, action: 'ban' })}>Ban</button></span>}
            </li>)}</ul></section>
          {data.sanctions.length > 0 && <section className="control-block" aria-labelledby="case-sanctions"><h3 id="case-sanctions">Warnings and bans</h3>
            <ul className="control-facts">{data.sanctions.map((given) => <SanctionCard key={given.id} sanction={given} onPlayer={onPlayer} onChanged={() => void reload()} />)}</ul></section>}
          <section className="control-block" aria-labelledby="case-evidence"><h3 id="case-evidence">Evidence and notes</h3>
            <ul className="control-facts">{data.items.filter((item) => item.kind !== 'player').map((item) => <li key={item.id}><Item item={item} names={data.names} onHand={onHand} onPlayer={onPlayer} /><p className="muted small"><span translate="no">{item.added_by}</span> · {fmtLocalDate(item.added_at)}</p></li>)}</ul>
            {isOpen && <form className="own-card control-form" onSubmit={submitItem}>
              <label className="own-field"><span>Add</span><select value={add.kind} onChange={(e) => setAdd({ kind: e.target.value as typeof add.kind, value: '' })}><option value="note">Note</option><option value="player">Player number</option><option value="hand">Hand ID</option></select></label>
              {add.kind === 'note'
                ? <textarea aria-label="Note" rows={3} required maxLength={2000} value={add.value} onChange={(e) => setAdd({ ...add, value: e.target.value })} />
                : <input className="admin-input" aria-label={add.kind === 'player' ? 'Player number' : 'Hand ID'} required value={add.value} onChange={(e) => setAdd({ ...add, value: e.target.value })} />}
              <button className="btn btn-gold btn-sm" disabled={isBusy}>Add</button>
            </form>}</section>
          <form className="own-card control-form" onSubmit={submitDecision}>
            <h3>{isOpen ? 'Close this case' : 'Open this case again'}</h3>
            {isOpen && <label className="own-field"><span>Decision</span><select required value={decision} onChange={(e) => setDecision(e.target.value as Decision)}><option value="">Choose…</option>{Object.entries(DECISIONS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>}
            <label className="own-field"><span>{isOpen ? 'What was found and decided' : 'Reason'}</span><textarea rows={3} required minLength={3} maxLength={1000} value={summary} onChange={(e) => setSummary(e.target.value)} /></label>
            {isOpen && <p className="muted small">Closing a case does not warn or ban anyone. Use the buttons next to each player.</p>}
            <button className="btn btn-gold btn-sm" disabled={isBusy}>{isOpen ? 'Close case' : 'Open again'}</button>
          </form>
        </>
      )}
      {sanction && <SanctionDialog player={sanction.player} action={sanction.action} caseId={id} onDone={() => void reload()} onClose={() => setSanction(null)} />}
    </>
  );
}
