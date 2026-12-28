// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { adminControlApi, type Sanction } from '../../lib/admin-control-api';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { useApp } from '../../lib/store';
import { errorText } from '../../lib/useLoaded';

function AppealAnswer({ sanction, onChanged }: { sanction: Sanction; onChanged: () => void }) {
  const { toast } = useApp();
  const [answer, setAnswer] = useState('');
  const [isBusy, setBusy] = useState(false);
  const send = async (isAccepted: boolean) => {
    setBusy(true);
    try { await adminControlApi.answerAppeal(sanction.id, isAccepted, answer); toast({ kind: 'success', title: isAccepted ? 'Appeal accepted' : 'Appeal refused' }); onChanged(); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); }
    setBusy(false);
  };
  const isReady = answer.trim().length >= 3 && !isBusy;
  return (
    <div className="control-form">
      <label className="own-field"><span>Your answer to the player</span><textarea rows={2} maxLength={400} value={answer} onChange={(e) => setAnswer(e.target.value)} /></label>
      <div className="own-actions">
        <button type="button" className="btn btn-gold btn-sm" disabled={!isReady} onClick={() => void send(true)}>Accept and end the ban</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!isReady} onClick={() => void send(false)}>Refuse the appeal</button>
      </div>
    </div>
  );
}

const APPEALS = { open: 'Waiting', accepted: 'Accepted', refused: 'Refused', ended: 'Ban ended' };

/** One warning or ban: why, how long, and the player's appeal. */
export function SanctionCard({ sanction: s, onChanged, onPlayer }: { sanction: Sanction; onChanged: () => void; onPlayer?: (id: number) => void }) {
  const { user } = useApp();
  const isRunning = s.kind === 'ban' && !s.lifted_at;
  return (
    <li>
      <p><span className={`own-badge ${isRunning ? 'err' : ''}`}>{s.kind === 'warning' ? 'Warning' : isRunning ? 'Banned' : 'Ban ended'}</span> {onPlayer && <button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(s.user_id)}>{s.nick}</button>} <span translate="no">{s.reason}</span></p>
      {s.message && <p className="small"><span className="muted">Told the player</span>: <span translate="no">{s.message}</span></p>}
      <p className="muted small">{fmtLocalDate(s.created_at)} · <span translate="no">{s.created_by}</span>
        {s.kind === 'ban' && <> · {s.lifted_at ? <><span>Ended</span> {fmtLocalDate(s.lifted_at)}</> : s.ends_at ? <><span>until</span> {fmtLocalDate(s.ends_at)}</> : <span>No end</span>}</>}</p>
      {s.appeal && <blockquote><b>Appeal</b> {s.appeal_status && <span className="own-badge">{APPEALS[s.appeal_status]}</span>}<p translate="no">{s.appeal}</p>{s.appeal_answer && <p className="muted small" translate="no">{s.appeal_answer}</p>}</blockquote>}
      {s.appeal_status === 'open' && user?.is_admin && <AppealAnswer sanction={s} onChanged={onChanged} />}
    </li>
  );
}
