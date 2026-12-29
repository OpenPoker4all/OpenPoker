// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { adminControlApi, type SanctionAction } from '../../lib/admin-control-api';
import { GRANT_REASON_MAX, GRANT_REASON_MIN } from '../../lib/grantReason';
import { STAFF_BAN_DAYS } from '../../lib/adminForms';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import '../../admin-control.css';

const TEXT: Record<SanctionAction, { title: string; about: string; button: string; done: string }> = {
  warn: { title: 'Warn this player', about: 'The player gets your message in their Messages. Nothing else changes.', button: 'Send warning', done: 'Warning sent' },
  ban: { title: 'Ban this player', about: 'They are signed out and removed from every table. When they sign in, they see your message and can appeal once.', button: 'Ban', done: 'Player banned' },
  unban: { title: 'End this ban', about: 'The player can sign in again at once.', button: 'End the ban', done: 'Ban ended' },
};
const LENGTHS: [number, string][] = [[1, '1 day'], [3, '3 days'], [7, '7 days'], [14, '14 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'No end']];
const DEFAULT_DAYS = 7;

type Props = { player: { id: number; nick: string }; action: SanctionAction; caseId?: number; onDone: () => void; onClose: () => void };

/** Warn, ban or unban one player, with an internal reason and what the player is told. */
export function SanctionDialog({ player, action, caseId, onDone, onClose }: Props) {
  const { toast, user } = useApp();
  const lengths = user?.is_admin ? LENGTHS : LENGTHS.filter(([value]) => value > 0 && value <= STAFF_BAN_DAYS);
  const dialog = useRef<HTMLDialogElement>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [days, setDays] = useState<number | null>(null); // null until someone chooses
  // A ban replaces the running one, so its length is never filled in for an account that is banned already.
  const { data: now, error: nowError, reload } = useLoaded(useCallback(async () => (action === 'ban' ? adminControlApi.sanctions(player.id) : null), [action, player.id]));
  const running = now?.banned ? now.sanctions.find(({ kind, lifted_at }) => kind === 'ban' && !lifted_at) : undefined;
  const length = days ?? (now && !now.banned ? DEFAULT_DAYS : null);
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  const text = TEXT[action];
  // Closing it before it leaves the page gives the focus back to the button that opened it.
  useLayoutEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      await adminControlApi.sanction(player.id, { action, reason: reason.trim(), ...(action === 'unban' ? {} : { message: message.trim(), caseId }), ...(action === 'ban' && length ? { days: length } : {}) });
      toast({ kind: 'success', title: text.done, body: player.nick });
      onDone(); onClose();
    } catch (e: unknown) { setError(errorText(e)); setBusy(false); }
  };

  return (
    <dialog ref={dialog} className="confirm-login sanction-dialog" aria-labelledby="sanction-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onSubmit={submit}>
        <h3 id="sanction-title">{text.title}</h3>
        <p><b translate="no">{player.nick}</b> <span className="muted small">#{player.id}</span></p>
        <p className="muted small">{text.about}</p>
        {now?.banned && <p className="own-notice warn" role="status"><span>This player is already banned.</span> {running?.ends_at ? <><span>The ban ends</span> {fmtLocalDate(running.ends_at)}.</> : <span>The ban has no end.</span>} {user?.is_admin ? <span>What you choose here replaces it.</span> : <span>Only an administrator can change it.</span>}</p>}
        {nowError && <p className="own-notice err" role="alert">{nowError} <button type="button" className="ma-text-button" onClick={() => void reload()}>Try again</button></p>}
        {action === 'ban' && <label className="own-field"><span>How long</span><select required disabled={!now} value={length ?? ''} onChange={(e) => setDays(Number(e.target.value))}>{length === null && <option value="">Choose…</option>}{lengths.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>}
        <label className="own-field"><span>Reason, not shown to the player</span><input required autoFocus minLength={GRANT_REASON_MIN} maxLength={GRANT_REASON_MAX} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
        {action !== 'unban' && <label className="own-field"><span>{action === 'warn' ? 'Message to the player' : 'Message to the player (optional)'}</span><textarea rows={4} required={action === 'warn'} minLength={3} maxLength={400} value={message} onChange={(e) => setMessage(e.target.value)} /></label>}
        {error && <p className="own-notice err" role="alert">{error}</p>}
        <div className="confirm-login-actions">
          <button type="button" className="btn btn-dark" onClick={onClose}>Cancel</button>
          <button className="btn btn-red" disabled={isBusy || (action === 'ban' && (!now || (now.banned && !user?.is_admin)))}>{text.button}</button>
        </div>
      </form>
    </dialog>
  );
}
