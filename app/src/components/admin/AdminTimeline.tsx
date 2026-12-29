// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { adminFindApi, type TimelineEvent, type TimelineKind, type TimelinePage, type TimelineSource } from '../../lib/admin-find-api';
import { amountText, plainName, plainValue, recordedChanges } from '../../lib/timelineText';
import { chipText } from '../../lib/tournamentMoney';
import { ChangeList } from './ChangeList';

const SOURCES: Record<TimelineSource, string> = {
  money: 'Money', hands: 'Hands', entries: 'Event entries', reports: 'Reports', support: 'Support', sessions: 'Sign-ins', account: 'Account', changes: 'Changes and actions',
};
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

type Open = { onHand: (id: string) => void; onPlayer?: (id: number) => void; onRecord?: (kind: 'table' | 'tournament', id: string) => void };

function EventText({ event, about, onHand, onPlayer, onRecord }: { event: TimelineEvent; about: TimelineKind } & Open) {
  const person = (id: number, nick: string | null) => (about === 'player' || !onPlayer ? <b translate="no">{nick ?? `#${id}`}</b> : <button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(id)}>{nick ?? `#${id}`}</button>);
  switch (event.type) {
    case 'money': return <>{about !== 'player' && <>{person(event.user_id, event.nick)} </>}<b className={event.amount < 0 ? 'timeline-minus' : 'timeline-plus'}>{amountText(event.currency, event.amount)}</b> <span>{plainName(event.kind)}</span>
      <small translate="no">{event.memo}</small></>;
    case 'hands': return <><button type="button" className="ma-text-button" onClick={() => onHand(event.hand_id)}>Open hand</button> <span translate="no">{event.table_name}</span> · <span>Pot</span> {chipText(event.pot, Boolean(event.whole_chips))}
      <small>{event.won !== undefined ? <><span>Put in</span> {chipText(event.paid_in, Boolean(event.whole_chips))} · <span>Won</span> {chipText(event.won, Boolean(event.whole_chips))}</> : <><span>Won by</span> <span translate="no">{event.winners.join(', ') || '—'}</span></>}</small></>;
    case 'entries': return <>{about === 'tournament' ? person(event.user_id, event.nick) : onRecord ? <button type="button" className="ma-text-button" translate="no" onClick={() => onRecord('tournament', event.tournament_id)}>{event.tournament ?? event.tournament_id}</button> : <b translate="no">{event.tournament ?? event.tournament_id}</b>} <span>entered the event</span></>;
    case 'reports': return <><b translate="no">{event.reporter ?? `#${event.reporter_id}`}</b> <span>reported</span> <b translate="no">{event.target ?? `#${event.target_id}`}</b> <span translate="no">{event.reason}</span>
      <small><span>{plainName(event.status)}</span> <span translate="no">{event.detail}</span>{event.hand_id && <> <button type="button" className="ma-text-button" onClick={() => onHand(event.hand_id)}>Open hand</button></>}</small></>;
    case 'support': return <><span>Asked for help</span> <b translate="no">{event.subject}</b><small>{plainName(event.status)}</small></>;
    case 'sessions': return <><span>Signed in</span><small translate="no">{event.device || '—'}</small></>;
    case 'account': return <span>Account created</span>;
    default: {
      const { changes, text } = recordedChanges(event.detail);
      return <><b>{plainName(event.action)}</b> <span>by</span> <span translate="no">{event.actor ?? 'system'}</span>{changes.length ? <ChangeList changes={Object.fromEntries(changes)} inWholeChips={Boolean(event.whole_chips)} /> : <small translate="no">{event.action === 'end_campaign' ? text : plainValue('', text)}</small>}</>;
    }
  }
}

/** Everything recorded about one player, table or event, newest first. */
export function AdminTimeline({ kind, id, ...open }: { kind: TimelineKind; id: string } & Open) {
  const [only, setOnly] = useState<TimelineSource | ''>('');
  const [page, setPage] = useState<TimelinePage | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const latest = useRef(0); // Only the newest request may fill the list.

  const load = useCallback(async (before?: string) => {
    const turn = ++latest.current;
    setBusy(true);
    try {
      const next = await adminFindApi.timeline(kind, id, only || undefined, before);
      if (turn !== latest.current) return;
      setPage((shown) => (before && shown ? { ...next, events: [...shown.events, ...next.events] } : next));
      setError('');
    } catch (e: unknown) { if (turn === latest.current) setError(errorText(e)); }
    if (turn === latest.current) setBusy(false);
  }, [kind, id, only]);
  useEffect(() => { void load(); }, [load]);
  /** The old list goes at once, so nothing stands under a filter it does not belong to. */
  const show = (source: TimelineSource | '') => {
    if (source === only) return;
    setPage((shown) => shown && { ...shown, events: [], before: null });
    setOnly(source);
  };

  return (
    <section aria-label="History">
      {page && (
        <div className="own-tabs" role="group" aria-label="Show only">
          {(['', ...page.sources] as const).map((source) => (
            <button key={source} type="button" aria-pressed={only === source} className={`own-tab${only === source ? ' is-active' : ''}`} onClick={() => show(source)}>{source ? SOURCES[source] : 'Everything'}</button>
          ))}
        </div>
      )}
      {error && <p className="own-notice err" role="alert"><span>The history could not be loaded.</span> <span>{error}</span> <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button></p>}
      {!page && !error && <p className="muted">Loading…</p>}
      {page && (
        <>
          {page.olderHandsWaiting > 0 && <p className="muted small">Older hands are still being added to this list.</p>}
          {page.changesWaiting && <p className="muted small">Older changes are still being added to this list.</p>}
          <ol className="timeline" aria-busy={busy}>
            {page.events.map((event) => (
              <li key={`${event.type}-${event.id}`} className={`timeline-${event.type}`}>
                <time dateTime={event.at ?? undefined}>{fmtLocalDate(event.at)}</time>
                <div><EventText event={event} about={kind} {...open} /></div>
              </li>
            ))}
          </ol>
          {!page.events.length && !error && <p className="muted">{busy ? 'Loading…' : 'Nothing is recorded here.'}</p>}
          {page.before && <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void load(page.before!)}>Show older</button>}
        </>
      )}
    </section>
  );
}
