import { useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import '../recovery-code.css';

const MIN_PASSWORD_LENGTH = 6;
const EMAIL_LINK_PATHS = ['/reset-password', '/confirm-email'];
export const isEmailLinkPath = (path: string) => EMAIL_LINK_PATHS.includes(path);

/** Where a link in an email opens. It acts only on a press: mail programs open links by themselves to check them. */
export function EmailLinkPage() {
  const { route, navigate, acceptSession, user, refreshUser, toast } = useApp();
  const [path, query] = route.split('?');
  const token = new URLSearchParams(query).get('token') || '';
  const isReset = path === '/reset-password';
  const [password, setPassword] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [confirmed, setConfirmed] = useState(false);
  const title = isReset ? 'Choose a new password' : confirmed ? 'Email address confirmed' : 'Confirm your email address';
  const submit = async () => {
    setBusy(true); setError('');
    try {
      if (isReset) {
        const session = await api.resetByEmail(token, password);
        acceptSession(session);
        toast({ kind: 'success', title: 'Password changed', body: session.recoveryCancelled ? 'Your other devices were signed out. Your recovery code was cancelled: make a new one in Account security.' : 'Your other devices were signed out.' });
      } else {
        await api.confirmEmail(token, password);
        setConfirmed(true);
        if (user) void refreshUser();
      }
    } catch (e: any) { setError(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };
  return <main className="email-link login2-modal" aria-label={title}>
    <div className="login2-modal-card">
      <h3>{title}</h3>
      {error && <div className="login2-error" role="alert">{error}</div>}
      {confirmed ? <p role="status">You can now use this address to reset a forgotten password.</p>
        : <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          {!isReset && <p>Enter the password of your OpenPlayers account to finish. This address can then reset it if you forget it.</p>}
          <div className="login2-field"><label htmlFor="email-link-password">{isReset ? 'New password' : 'Current password'}</label>
            <div className="login2-input"><input id="email-link-password" type="password" required autoFocus minLength={isReset ? MIN_PASSWORD_LENGTH : undefined} autoComplete={isReset ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} /></div></div>
          <button className="login2-cta" disabled={busy}>{busy ? 'Please wait…' : isReset ? 'Set new password' : 'Confirm this address'}</button>
        </form>}
      <button type="button" className="login2-modal-close recovery-skip" onClick={() => navigate('/')}>{confirmed ? 'Continue' : 'Go to OpenPlayers'}</button>
    </div>
  </main>;
}
