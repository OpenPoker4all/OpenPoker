// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useState } from 'react';
import { api, User } from '../../lib/api';
import { playMoney } from '../../lib/tournamentMoney';
import { userEditBody } from '../../lib/adminForms';

/** Edit one player. Only changed fields are sent; the dialog stays open, with the reason, when a save is refused. */
export function AdminUserEdit({ user, onClose, onSaved }: { user: User; onClose: () => void; onSaved: () => Promise<void> }) {
  // What the last successful save left, so a retry after a refused password does not resend the profile.
  const [shown, setShown] = useState(user);
  const [edited, setEdited] = useState(user);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const body = userEditBody(shown, edited);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try {
      if (body) { await api.admin.userAction(user.id, body); setShown(edited); }
      if (password) await api.admin.userAction(user.id, { action: 'resetpw', password });
      await onSaved();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'The change was not saved.');
      setBusy(false);
    }
  };
  const text = (key: 'nick' | 'email', label: string, type = 'text') => (
    <label><span className="admin-label">{label}</span><input className="admin-input" type={type} value={edited[key] || ''} onChange={(e) => setEdited({ ...edited, [key]: e.target.value })} /></label>
  );
  const number = (key: 'balance' | 'tickets' | 'vip_level', label: string) => (
    <label><span className="admin-label">{label}</span><input className="admin-input" type="number" step={1} required value={edited[key] ?? 0} onChange={(e) => setEdited({ ...edited, [key]: Number(e.target.value) })} /></label>
  );

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal wide" role="dialog" aria-label={`Edit ${user.nick}`} onClick={(e) => e.stopPropagation()} onSubmit={save}>
        <div className="modal-head"><h3>Edit {user.nick} · #{user.id}</h3><button type="button" className="title-icon" aria-label="Close" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          <div className="admin-form">
            {text('nick', 'Nickname')}
            {text('email', 'Email', 'email')}
            {number('balance', `Play Money, in cents (${playMoney(edited.balance)})`)}
            {number('tickets', 'Tickets')}
            {number('vip_level', 'VIP level')}
            <label><span className="admin-label">New password</span><input className="admin-input" type="password" autoComplete="new-password" placeholder="leave blank to keep" value={password} onChange={(e) => setPassword(e.target.value)} /></label>
          </div>
          <p className="muted small">Only the fields you change are saved. If the player won or spent chips while this was open, a balance change is refused.</p>
          {error && <div className="own-notice err" role="alert">{error}</div>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn btn-dark" onClick={onClose}>Cancel</button>
          <button className="btn btn-red" disabled={busy || (!body && !password)}>Save</button>
        </div>
      </form>
    </div>
  );
}
