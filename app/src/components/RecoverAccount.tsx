import { useEffect, useState } from 'react';
import { api, setToken, type User } from '../lib/api';
import { useApp } from '../lib/store';
import { NewRecoveryCode } from './RecoveryCode';

const MIN_PASSWORD_LENGTH = 6;

/** Ask for a reset link. The answer is the same for every name, so it never says whether an account exists. */
function EmailResetForm({ login, setLogin, onUseCode }: { login: string; setLogin: (login: string) => void; onUseCode: () => void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [sent, setSent] = useState(false);
  const submit = async () => {
    setBusy(true); setError('');
    try { await api.askForReset(login.trim()); setSent(true); } catch (e: any) { setError(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };
  return <>
    {error && <div className="login2-error" role="alert">{error}</div>}
    {sent ? <p role="status">If this account has a confirmed email address, a link is on its way. It works for 30 minutes. Check your spam folder too.</p>
      : <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <p>We will send a link to the confirmed email address of your account.</p>
        <div className="login2-field"><label htmlFor="forgot-id">Account ID, nickname or email</label>
          <div className="login2-input"><input id="forgot-id" required autoFocus autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} /></div></div>
        <button className="login2-cta" disabled={busy}>{busy ? 'Please wait…' : 'Email me a link'}</button>
      </form>}
    <button type="button" className="login2-modal-close recovery-skip" onClick={onUseCode}>Use a recovery code instead</button>
  </>;
}

/** "Forgot password?": a link by email, a recovery code, or support. */
export function RecoverAccount({ loginId, onClose }: { loginId: string; onClose: () => void }) {
  const { acceptSession } = useApp();
  const [login, setLogin] = useState(loginId), [code, setCode] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const [done, setDone] = useState<{ token: string; user: User } | null>(null), [newCode, setNewCode] = useState('');
  const [byEmail, setByEmail] = useState<boolean | null>(null); // null until the site has answered
  useEffect(() => { void api.emailReset().then(({ enabled }) => setByEmail(enabled)).catch(() => setByEmail(false)); }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setError('');
    try { await work(); } catch (e: any) { setError(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };
  const submit = () => run(async () => {
    const session = await api.recoverAccount(login.trim(), code, password);
    setToken(session.token); // The new code is made by the signed-in player.
    setDone(session);
  });
  if (done) return <div className="login2-modal" role="dialog" aria-modal="true" aria-label="Password changed">
    <div className="login2-modal-card">
      <h3>Password changed</h3>
      {error && <div className="login2-error" role="alert">{error}</div>}
      {newCode ? <NewRecoveryCode code={newCode} onSaved={() => acceptSession(done)} saved="I have saved it, continue" /> : <>
        <p>Your other devices were signed out. Your recovery code was used and no longer works. Make a new one now, in case you need it again.</p>
        <button type="button" className="login2-cta" disabled={busy} onClick={() => void run(async () => setNewCode((await api.createRecoveryCode(password)).code))}>Make a new recovery code</button>
        <button type="button" className="login2-modal-close recovery-skip" onClick={() => acceptSession(done)}>Continue without one</button>
      </>}
    </div>
  </div>;
  return <div className="login2-modal" role="dialog" aria-modal="true" aria-label="Reset your password" onClick={onClose} onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}>
    <div className="login2-modal-card" onClick={(e) => e.stopPropagation()}>
      <h3>Reset your password</h3>
      {byEmail && <EmailResetForm login={login} setLogin={setLogin} onUseCode={() => setByEmail(false)} />}
      {byEmail === false && <>
      <p>Use the recovery code you saved at signup or the latest one from Account security.</p>
      {error && <div className="login2-error" role="alert">{error}</div>}
      <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <div className="login2-field"><label htmlFor="recover-id">Account ID or nickname</label>
          <div className="login2-input"><input id="recover-id" required autoComplete="username" value={login} onChange={(e) => setLogin(e.target.value)} /></div></div>
        <div className="login2-field"><label htmlFor="recover-code">Recovery code</label>
          <div className="login2-input"><input id="recover-code" required autoFocus autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX-XXXXX-XXXXX" value={code} onChange={(e) => setCode(e.target.value)} /></div></div>
        <div className="login2-field"><label htmlFor="recover-password">New password</label>
          <div className="login2-input"><input id="recover-password" type="password" required minLength={MIN_PASSWORD_LENGTH} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} /></div></div>
        <button className="login2-cta" disabled={busy}>{busy ? 'Please wait…' : 'Set new password'}</button>
      </form>
      </>}
      <p className="recovery-support">Cannot get in? Contact support and include your account ID or nickname.</p>
      <p className="login2-modal-note">support@openplayers.live</p>
      <button type="button" className="login2-modal-close" onClick={onClose}>Close</button>
    </div>
  </div>;
}
