// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useState } from 'react';
import { adminControlApi, type ApprovalCurrency, type Approvals } from '../../lib/admin-control-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import { useI18n } from '../../lib/i18n';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { LoadState } from './LoadState';

const CURRENCIES: Record<ApprovalCurrency, string> = { USD: 'Play Money', TICKET: 'Tickets', GEM: 'Gems' };
const STATUS: Record<Approvals['requests'][number]['status'], [string, string]> = { open: ['Waiting', 'warn'], approved: ['Approved', 'ok'], refused: ['Refused', 'err'], expired: ['Expired', ''] };
const count = (value: number) => value.toLocaleString(appLocale());
const NOTHING = { currency: 'USD' as ApprovalCurrency, amount: '', reason: '' };

/** A second administrator for large amounts: off until someone switches it on. */
export function AdminApprovals({ onChanged }: { onChanged: () => void }) {
  const { toast } = useApp();
  const { t } = useI18n();
  const { data, error, reload } = useLoaded(adminControlApi.approvals);
  const [draft, setDraft] = useState(NOTHING);
  const [isBusy, setBusy] = useState(false);

  const act = async (title: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title }); return true; }
    catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); return false; }
    finally { await reload(); onChanged(); setBusy(false); }
  };
  const ask = async (event: FormEvent) => {
    event.preventDefault();
    if (await act('Request sent', () => adminControlApi.askApproval({ ...draft, amount: Number(draft.amount) }))) setDraft(NOTHING);
  };
  const turnOff = () => { if (window.confirm(t('Stop asking for a second administrator? It takes effect in 24 hours.'))) void act('It switches off in 24 hours', () => adminControlApi.setApprovals(false)); };

  return (
    <section className="control-block approvals" aria-labelledby="approvals-title">
      <h3 id="approvals-title">Second administrator for large amounts {data && <span className={`own-badge${data.on ? ' ok' : ''}`}>{data.on ? 'On' : 'Off'}</span>}</h3>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data && (
        <>
          <p className="own-sub">When this is on, one administrator can create up to the first amount a day. Above it, another administrator must agree.</p>
          <p className="own-sub"><span>One administrator, per day</span>: <b>{count(data.aboveChips)}</b> · <span>All administrators together, per day</span>: <b>{count(data.dailyChips)}</b></p>
          {data.offAt && <p className="own-notice err"><span>It switches off on</span> {fmtLocalDate(data.offAt)}</p>}
          <div className="own-actions">
            {(!data.on || data.offAt) && <button type="button" className="btn btn-gold btn-sm" disabled={isBusy || data.administrators < 2} onClick={() => void act('Large amounts now need a second administrator', () => adminControlApi.setApprovals(true))}>{data.offAt ? 'Keep it on' : 'Turn on'}</button>}
            {data.on && !data.offAt && <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={turnOff}>Turn off</button>}
            {!data.on && data.administrators < 2 && <span className="muted small">You are the only administrator. Give someone else an administrator account first.</span>}
          </div>
          {data.on && (
            <form className="own-card control-form" onSubmit={ask}>
              <h4>Ask for a larger amount today</h4>
              <div className="own-form-grid">
                <label className="own-field"><span>Currency</span><select value={draft.currency} onChange={(e) => setDraft({ ...draft, currency: e.target.value as ApprovalCurrency })}>{Object.entries(CURRENCIES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
                <label className="own-field"><span>Extra amount</span><input type="number" required min={1} max={data.dailyChips} step={1} value={draft.amount} onChange={(e) => setDraft({ ...draft, amount: e.target.value })} /></label>
                <label className="own-field"><span>Reason</span><input required minLength={3} maxLength={200} value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} /></label>
              </div>
              <button className="btn btn-gold btn-sm" disabled={isBusy}>Ask</button>
            </form>
          )}
          {data.requests.length > 0 && (
            <ul className="control-facts">{data.requests.map((request) => {
              const [label, tone] = STATUS[request.status];
              return (
                <li key={request.id}>
                  <b>{count(request.amount)}</b> <span>{CURRENCIES[request.currency]}</span> <span className={`own-badge ${tone}`}>{label}</span>
                  <p><span translate="no">{request.reason}</span></p>
                  <p className="muted small"><span translate="no">{request.asked_by}</span> · {fmtLocalDate(request.created_at)}{request.answered_by && <> · <span>Answered by</span> <span translate="no">{request.answered_by}</span></>}</p>
                  {request.status === 'open' && <div className="own-actions">
                    {request.is_mine ? <span className="muted small">Another administrator must approve this.</span>
                      : <button type="button" className="btn btn-gold btn-sm" disabled={isBusy} onClick={() => void act('Approved for today', () => adminControlApi.answerApproval(request.id, true))}>Approve for today</button>}
                    <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={() => void act('Request refused', () => adminControlApi.answerApproval(request.id, false))}>{request.is_mine ? 'Withdraw request' : 'Refuse'}</button>
                  </div>}
                </li>
              );
            })}</ul>
          )}
        </>
      )}
    </section>
  );
}
