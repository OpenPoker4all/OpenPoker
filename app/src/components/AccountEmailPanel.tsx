import { useEffect, useState } from 'react';
import { api, type AccountEmail } from '../lib/api';
import { useApp } from '../lib/store';

/** Account security: the address that can reset a forgotten password, once the player has confirmed it. */
export function AccountEmailPanel() {
  const { toast } = useApp();
  const [status, setStatus] = useState<AccountEmail | null>(null);
  const [email, setEmail] = useState(''), [password, setPassword] = useState(''), [sentTo, setSentTo] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => {
    void api.accountEmail().then((next) => { setStatus(next); if (!next.confirmed) setEmail(next.email); }).catch(() => setStatus(null));
  }, []);
  if (!status?.enabled || !status.available) return null;
  const send = async () => {
    setBusy(true);
    try { await api.setAccountEmail(email.trim(), password); setSentTo(email.trim()); setPassword(''); }
    catch (e: any) { toast({ kind: 'error', title: 'No email was sent', body: e.message }); }
    finally { setBusy(false); }
  };
  return <section className="recovery-panel account-email-panel" aria-label="Email address">
    <div className="panel-title">Email address</div>
    <div className="kv"><span>Status</span><b>{status.confirmed ? 'Confirmed' : 'Not confirmed'}</b></div>
    {status.confirmed && <div className="kv"><span>Address</span><b className="account-email-address">{status.email}</b></div>}
    <p className="muted small">A confirmed address lets you reset a forgotten password by email.</p>
    {sentTo ? <p role="status">We sent a link to <b className="account-email-address">{sentTo}</b>. Open it within 24 hours to confirm the address. Check your spam folder too.</p>
      : <form onSubmit={(e) => { e.preventDefault(); void send(); }}>
        <div className="field"><label>{status.confirmed ? 'New email address' : 'Email address'}<input type="email" required maxLength={120} autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label></div>
        <div className="field"><label>Current password<input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label></div>
        <button className="btn btn-red btn-sm" disabled={busy || !email.trim() || !password}>{busy ? 'Sending…' : 'Send confirmation link'}</button>
      </form>}
  </section>;
}
