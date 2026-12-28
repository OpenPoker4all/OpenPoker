// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { api, type AccountLock } from '../lib/api';
import { appLocale } from '../lib/appLocale';
import '../locked-account.css';

const APPEAL = { min: 10, max: 1000 };

/** Shown after the right password of a locked account: why, until when, and one appeal. */
export function LockedAccount({ lock, onClose }: { lock: AccountLock; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState('');
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  const [isSent, setSent] = useState(false);
  useLayoutEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true); setError('');
    try { await api.appeal(lock.ticket!, text); setSent(true); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Something went wrong'); }
    setBusy(false);
  };
  return (
    <dialog ref={dialog} className="login2-modal-card locked-account" aria-labelledby="locked-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h3 id="locked-title">This account is locked</h3>
      <p>{lock.until ? <><span>Locked until</span> <b>{new Date(lock.until).toLocaleString(appLocale(), { dateStyle: 'long', timeStyle: 'short' })}</b></> : <span>No end date is set.</span>}</p>
      {lock.message && <blockquote translate="no">{lock.message}</blockquote>}
      {lock.appeal === 'refused' && <><p>Your appeal was refused.</p><blockquote translate="no">{lock.answer}</blockquote></>}
      {lock.appeal === 'open' && <p role="status">Your appeal is waiting for an answer.</p>}
      {isSent && <p role="status">Your appeal was sent. Sign in here again to see the answer.</p>}
      {lock.ticket && !isSent && (
        <form onSubmit={submit}>
          <label htmlFor="appeal-text">Your appeal</label>
          <p id="appeal-help">Tell us what happened. You can appeal once, and a person will read it.</p>
          <textarea id="appeal-text" aria-describedby="appeal-help" rows={5} required autoFocus minLength={APPEAL.min} maxLength={APPEAL.max} value={text} onChange={(e) => setText(e.target.value)} />
          {error && <div className="login2-error" role="alert">{error}</div>}
          <button className="login2-cta" disabled={isBusy}>{isBusy ? 'Please wait…' : 'Send appeal'}</button>
        </form>
      )}
      <p className="login2-modal-note">support@openplayers.live</p>
      <button type="button" className="login2-modal-close" autoFocus={!lock.ticket} onClick={onClose}>Close</button>
    </dialog>
  );
}
