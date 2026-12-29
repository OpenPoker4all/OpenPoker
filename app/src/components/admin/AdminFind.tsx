// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useEffect, useRef, useState } from 'react';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { adminFindApi, type FindKind, type FindResult, type VersionKind } from '../../lib/admin-find-api';
import { plainName, plainValue } from '../../lib/timelineText';
import { playMoney } from '../../lib/tournamentMoney';

const WAIT_MS = 300;
const KINDS: Record<FindKind, string> = {
  player: 'Player', hand: 'Hand', table: 'Table', tournament: 'Tournament', club: 'Club', transaction: 'Transaction', order: 'Marketplace order', club_order: 'Club entry order',
  report: 'Player report', support: 'Support request', change: 'Change', mission: 'Mission', banner: 'Promotion', campaign: 'Promotion', settings: 'Setting',
};
const RECORDS: readonly FindKind[] = ['table', 'tournament', 'mission', 'banner', 'campaign', 'settings'];
const CENTS = new Set(['price_cents', 'fee_cents']);
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');
const canSearch = (q: string) => q.length >= 2 || /^#?\d+$/.test(q);

type Open = { onPlayer: (id: number) => void; onHand: (id: string) => void; onRecord: (kind: VersionKind, id: string, name: string) => void };

const factText = (facts: NonNullable<FindResult['facts']>, key: string) => {
  const value = facts[key];
  if (CENTS.has(key)) return `$${(Number(value) / 100).toFixed(2)}`;
  return (key === 'amount' || key === 'balance_after') && facts.currency === 'USD' ? playMoney(Number(value)) : plainValue(key, value);
};

/** A record without a page of its own: its facts, and the people and hand it leads to. */
function Facts({ result, onPlayer, onHand }: { result: FindResult } & Pick<Open, 'onPlayer' | 'onHand'>) {
  return (
    <div className="find-facts">
      <dl>{Object.keys(result.facts ?? {}).filter((key) => result.facts![key] !== null).map((key) => <div key={key}><dt>{plainName(key.replace(/_cents$/, ''))}</dt><dd translate="no">{factText(result.facts!, key)}</dd></div>)}</dl>
      <div className="row">
        {result.people?.map((person) => <button key={`${person.role}-${person.id}`} type="button" className="btn btn-ghost btn-sm" onClick={() => onPlayer(person.id)}><span>{plainName(person.role)}</span>: <span translate="no">{person.nick}</span></button>)}
        {result.hand && <button type="button" className="btn btn-ghost btn-sm" onClick={() => onHand(result.hand!)}>Open hand</button>}
      </div>
    </div>
  );
}

/** One search for players, hands, tables, events, payments, orders, reports and settings. */
export function AdminFind({ onPlayer, onHand, onRecord }: Open) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<FindResult[] | null>(null);
  const [error, setError] = useState('');
  const [shown, setShown] = useState('');
  const latest = useRef(0);
  const waiting = useRef(0);
  const q = text.trim();

  const search = async (value: string) => {
    const turn = ++latest.current;
    if (!canSearch(value)) { setResults(null); setError(''); return null; }
    try {
      const { results: found } = await adminFindApi.find(value);
      if (turn !== latest.current) return null;
      setResults(found); setError('');
      return found;
    } catch (e: unknown) { if (turn === latest.current) { setResults(null); setError(errorText(e)); } return null; }
  };
  useEffect(() => {
    waiting.current = window.setTimeout(() => { void search(q); }, WAIT_MS);
    return () => window.clearTimeout(waiting.current);
  }, [q]);

  const keyOf = (result: FindResult) => `${result.kind}-${result.id}`;
  const open = (result: FindResult) => {
    if (result.kind === 'player' || result.kind === 'club') onPlayer(Number(result.id));
    else if (result.kind === 'hand') onHand(result.id);
    else if (RECORDS.includes(result.kind)) onRecord(result.kind as VersionKind, result.kind === 'settings' ? '' : result.id, result.kind === 'settings' ? '' : result.title);
    else setShown(shown === keyOf(result) ? '' : keyOf(result));
  };
  /** Enter opens the page of an ID that means exactly one thing. */
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    window.clearTimeout(waiting.current); // The search while typing must not replace this one.
    const exact = (await search(q))?.filter((result) => result.isExact) ?? [];
    if (exact.length === 1) open(exact[0]);
  };

  return (
    <search className="admin-find">
      <form onSubmit={submit}>
        <label htmlFor="admin-find-text">Find anything</label>
        <input id="admin-find-text" type="search" autoComplete="off" value={text} placeholder="Any ID, name, login or email" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setText(''); }} />
      </form>
      <div aria-live="polite">
        {error && <p className="own-notice err"><span>The search failed.</span> <span>{error}</span></p>}
        {results && !results.length && <p className="muted small">Nothing has this ID or name.</p>}
        {results && results.length > 0 && (
          <ul className="find-results">
            {results.map((result) => (
              <li key={keyOf(result)}>
                <button type="button" aria-expanded={result.facts ? shown === keyOf(result) : undefined} onClick={() => open(result)}>
                  <span className="find-kind">{KINDS[result.kind]}</span>
                  <span className="find-title"><b translate="no">{result.kind === 'settings' || result.kind === 'change' ? plainName(result.title) : result.title}</b>{result.flag && <span className="own-badge err">{result.flag === 'banned' ? 'Banned' : 'Deleted'}</span>}{result.by && <span className="own-badge">Email matches</span>}</span>
                  <span className="find-note" translate="no">{[result.note, result.kind === 'settings' ? '' : `#${result.id}`].filter(Boolean).join(' · ')}</span>
                  {result.at && <time dateTime={result.at}>{fmtLocalDate(result.at)}</time>}
                </button>
                {result.facts && shown === keyOf(result) && <Facts result={result} onPlayer={onPlayer} onHand={onHand} />}
              </li>
            ))}
          </ul>
        )}
      </div>
    </search>
  );
}
