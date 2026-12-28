// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { setPasswordPrompt } from '../../lib/controlFetch';

/** Asks an administrator for their password when an action needs it. Shown above any open window. */
export function ConfirmLogin() {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<((confirmed: boolean) => void) | null>(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const finish = (confirmed: boolean) => {
    answer.current?.(confirmed);
    answer.current = null;
    setPassword(''); setError('');
    dialog.current?.close();
  };
  useEffect(() => {
    const remove = setPasswordPrompt(() => new Promise((resolve) => {
      answer.current = resolve;
      dialog.current?.showModal();
    }));
    return () => { remove(); answer.current?.(false); answer.current = null; };
  }, []);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try { await api.admin.confirmLogin(password); finish(true); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Try again.'); setPassword(''); }
    setBusy(false);
  };

  return (
    <dialog ref={dialog} className="confirm-login" aria-labelledby="confirm-login-title" onCancel={() => finish(false)}>
      <form onSubmit={submit}>
        <h3 id="confirm-login-title">Enter your password</h3>
        <p className="muted small">This action needs it. You will not be asked again for 10 minutes.</p>
        <input className="admin-input" type="password" autoComplete="current-password" required autoFocus aria-label="Password"
          aria-invalid={!!error} aria-describedby="confirm-login-error" value={password} onChange={(e) => setPassword(e.target.value)} />
        <p id="confirm-login-error" className="confirm-login-error small" role="alert">{error}</p>
        <div className="confirm-login-actions">
          <button type="button" className="btn btn-dark" onClick={() => finish(false)}>Cancel</button>
          <button className="btn btn-red" disabled={busy || !password}>Continue</button>
        </div>
      </form>
    </dialog>
  );
}
