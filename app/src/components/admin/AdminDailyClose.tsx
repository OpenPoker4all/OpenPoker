// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useCallback, useState } from 'react';
import { adminControlApi, type CloseSummary, type DailyClose, type Wallet } from '../../lib/admin-control-api';
import { fmtLocalDate, usd } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import { useApp } from '../../lib/store';
import { plainName } from '../../lib/timelineText';
import { playMoney } from '../../lib/tournamentMoney';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { AdminApprovals } from './AdminApprovals';
import { LoadState } from './LoadState';
import '../../admin-control.css';

const WALLETS: Record<Wallet, string> = { balance: 'Play Money', tickets: 'Tickets', gems: 'Gems' };
const BOOKS: Record<string, string> = { credits: 'OpenPlayers Credits', cash_chips: 'Cash Chips', diamonds: 'Diamonds' };
const amount = (wallet: Wallet, value: number) => (wallet === 'balance' ? playMoney(value) : value.toLocaleString(appLocale()));
const signed = (wallet: Wallet, value: number) => `${value > 0 ? '+' : ''}${amount(wallet, value)}`;
/** A UTC day, which must not slip to the day before in the reader's own time zone. */
const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString(appLocale(), { dateStyle: 'full', timeZone: 'UTC' });

function Status({ close }: { close: CloseSummary }) {
  if (close.status === 'balanced') return <span className="own-badge ok">Balanced</span>;
  if (close.status === 'start') return <span className="own-badge">Starting point</span>;
  return close.note ? <span className="own-badge warn">Explained</span> : <span className="own-badge err">Does not balance</span>;
}

function Equation({ close }: { close: DailyClose }) {
  return (
    <div className="admin-card admin-scroll">
      <table className="admin-table">
        <thead><tr><th>Wallet</th><th>At the start</th><th>Recorded movements</th><th>New accounts</th><th>Difference</th><th>At the end</th></tr></thead>
        <tbody>
          {(Object.keys(WALLETS) as Wallet[]).map((wallet) => {
            const total = close.totals[wallet];
            return <tr key={wallet}><td><b>{WALLETS[wallet]}</b></td><td>{amount(wallet, total.opening)}</td><td>{signed(wallet, total.moved)}</td><td>{signed(wallet, total.starting)}</td>
              <td className={total.gap ? 'close-gap' : 'muted'}>{signed(wallet, total.gap)}</td><td><b>{amount(wallet, total.closing)}</b></td></tr>;
          })}
        </tbody>
      </table>
    </div>
  );
}

function Explain({ id, note, onSaved }: { id: number; note: string | null; onSaved: () => void }) {
  const { toast } = useApp();
  const [text, setText] = useState(note ?? '');
  const [isBusy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try { await adminControlApi.explainClose(id, text); toast({ kind: 'success', title: 'Explanation saved' }); onSaved(); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Not saved', body: errorText(e) }); }
    setBusy(false);
  };
  return (
    <form className="own-card control-form" onSubmit={save}>
      <label className="own-field"><span>What caused this difference?</span><textarea rows={3} required minLength={3} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} /></label>
      <p className="muted small">This only records the reason. Correct a balance with a normal credit or edit.</p>
      <button className="btn btn-gold btn-sm" disabled={isBusy}>Save explanation</button>
    </form>
  );
}

function CloseDetails({ which, onPlayer, onBack }: { which: number | 'now'; onPlayer: (id: number) => void; onBack: () => void }) {
  const { data, error, reload } = useLoaded(useCallback(() => adminControlApi.close(which), [which]));
  const close = data?.close;
  return (
    <>
      <div className="own-header">
        <div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onBack}>← All days</button>
          {close && <><h2 className="admin-title control-title">{dayText(close.day)} <Status close={close} /></h2>
            <p className="own-sub">{close.from_at && <><span>From</span> {fmtLocalDate(close.from_at)} <span>until</span> </>}{fmtLocalDate(close.closed_at)}{which === 'now' && <> · <span>The day is still running; nothing is stored.</span></>}</p></>}
        </div>
        {which === 'now' && <button type="button" className="btn btn-ghost btn-sm" onClick={() => void reload()}>Check again</button>}
      </div>
      <LoadState error={error} isEmpty={!close} onRetry={() => void reload()} />
      {close && (
        <>
          {close.status === 'start' && <p className="own-notice ok">This is the first close. It notes what every wallet holds; from the next day on, every change must have a record.</p>}
          <Equation close={close} />
          {close.gaps.length > 0 && (
            <section className="control-block" aria-labelledby="close-gaps">
              <h3 id="close-gaps">Balances that changed without a record <small>{close.gapCount}</small></h3>
              <div className="admin-card admin-scroll"><table className="admin-table">
                <thead><tr><th>Player</th><th>Wallet</th><th>Expected</th><th>Actual</th><th>Difference</th></tr></thead>
                <tbody>{close.gaps.map((gap) => <tr key={`${gap.userId}-${gap.wallet}`}>
                  <td><button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(gap.userId)}>{gap.nick}</button> <span className="muted small">#{gap.userId}</span></td>
                  <td>{WALLETS[gap.wallet]}</td><td>{amount(gap.wallet, gap.expected)}</td><td>{amount(gap.wallet, gap.actual)}</td><td className="close-gap">{signed(gap.wallet, gap.gap)}</td></tr>)}</tbody>
              </table></div>
            </section>
          )}
          {close.status === 'difference' && close.id !== null && <Explain key={close.note_at ?? 'new'} id={close.id} note={close.note} onSaved={() => void reload()} />}
          <section className="control-block" aria-labelledby="close-books">
            <h3 id="close-books">Organizer accounts</h3>
            <ul className="control-facts">{close.books.map((book) => <li key={book.book}>
              <b>{BOOKS[book.book] ?? plainName(book.book)}</b> <span className="muted"><span>Accounts</span>: {book.accounts.toLocaleString(appLocale())}</span>{' '}
              {book.gaps.length === 0 ? <span className="own-badge ok">Matches its records</span> : <span className="own-badge err">Does not match its records</span>}
              {book.gaps.map((gap) => <p key={`${gap.owner}-${gap.account}`} className="small"><button type="button" className="ma-text-button" onClick={() => onPlayer(gap.owner)}>#{gap.owner}</button> <span translate="no">{gap.account}</span> <span>Difference</span>: {book.book === 'credits' ? usd(gap.held - gap.recorded) : (gap.held - gap.recorded).toLocaleString(appLocale())}</p>)}
            </li>)}</ul>
          </section>
          {close.kinds.length > 0 && (
            <section className="control-block" aria-labelledby="close-kinds">
              <h3 id="close-kinds">What moved</h3>
              <div className="admin-card admin-scroll"><table className="admin-table">
                <thead><tr><th>Kind</th><th>Wallet</th><th>Movements</th><th>To players</th><th>From players</th></tr></thead>
                <tbody>{close.kinds.map((row) => <tr key={`${row.wallet}-${row.kind}`}><td>{plainName(row.kind)}</td><td>{WALLETS[row.wallet]}</td><td>{row.count.toLocaleString(appLocale())}</td><td>{amount(row.wallet, row.received)}</td><td>{amount(row.wallet, -row.paid)}</td></tr>)}</tbody>
              </table></div>
            </section>
          )}
        </>
      )}
    </>
  );
}

/** Admin console "Daily close": every day the wallets balance, or the difference is named. */
export function AdminDailyClose({ onPlayer, onChanged }: { onPlayer: (id: number) => void; onChanged: () => void }) {
  const { user } = useApp();
  const [open, setOpen] = useState<number | 'now' | null>(null);
  const [before, setBefore] = useState<number[]>([]);
  const { data: page, error, reload } = useLoaded(useCallback(async () => ({
    before, result: await adminControlApi.closes(before.at(-1)),
  }), [before]));
  // A failed navigation leaves the last successful page in useLoaded. Never page from it.
  const data = page?.before === before ? page.result : null;
  if (open !== null) return <CloseDetails which={open} onPlayer={onPlayer} onBack={() => { setOpen(null); void reload(); onChanged(); }} />;
  return (
    <>
      <div className="own-header">
        <div><h2 className="admin-title">Daily close</h2><p className="own-sub">After midnight UTC every wallet is compared with its recorded movements. A difference stays here until someone explains it.</p></div>
        <button type="button" className="btn btn-gold btn-sm" onClick={() => setOpen('now')}>Check today now</button>
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data?.closes.length === 0 && <p className="muted">No day is closed yet. The first close comes after the next midnight UTC.</p>}
      {data && data.closes.length > 0 && (
        <ul className="control-list">{data.closes.map((close) => (
          <li key={close.id}><button type="button" onClick={() => setOpen(close.id)}>
            <b>{dayText(close.day)}</b> <Status close={close} />
            <span className="muted small"><span>Play Money</span>: {amount('balance', close.totals.balance.closing)}</span>
            {close.gapCount + close.newBookGaps > 0 && <span className="close-gap small"><span>Differences</span>: {close.gapCount + close.newBookGaps}</span>}
          </button></li>
        ))}</ul>
      )}
      {data && (before.length > 0 || data.hasMore) && <div className="own-actions">
        {before.length > 0 && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBefore(before.slice(0, -1))}>Newer</button>}
        {data?.hasMore && <button type="button" className="btn btn-ghost btn-sm" onClick={() => setBefore([...before, data.closes.at(-1)!.id!])}>Older</button>}
      </div>}
      {user?.is_admin && <AdminApprovals onChanged={onChanged} />}
    </>
  );
}
