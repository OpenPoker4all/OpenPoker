import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import '../recovery-code.css';

/** A new code, shown once. The player confirms they kept it before it goes away. */
export function NewRecoveryCode({ code, onSaved, saved = 'I have saved it' }: { code: string; onSaved: () => void; saved?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); } catch { setCopied(false); }
  };
  return <div className="recovery-new" role="status">
    <p>Your recovery code. Write it down or keep it in a password manager. It is shown only once and works once.</p>
    <output className="recovery-code">{code}</output>
    <div className="recovery-actions">
      <button type="button" className="btn btn-ghost btn-sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy code'}</button>
      <button type="button" className="btn btn-red btn-sm" onClick={onSaved}>{saved}</button>
    </div>
  </div>;
}

/** Account security: make or replace the code that resets a forgotten password. `version` changes after a password change. */
export function RecoveryCodePanel({ version = 0 }: { version?: number }) {
  const { toast } = useApp();
  const [status, setStatus] = useState<{ available: boolean; active: boolean } | null>(null);
  const [password, setPassword] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false);
  useEffect(() => { setCode(''); void api.recoveryStatus().then(setStatus).catch(() => setStatus(null)); }, [version]);
  if (!status?.available) return null;
  const create = async () => {
    setBusy(true);
    try {
      setCode((await api.createRecoveryCode(password)).code);
      setPassword(''); setStatus({ available: true, active: true });
    } catch (e: any) { toast({ kind: 'error', title: 'No code was made', body: e.message }); }
    finally { setBusy(false); }
  };
  return <section className="recovery-panel" aria-label="Recovery code">
    <div className="panel-title">Recovery code</div>
    <div className="kv"><span>Status</span><b>{status.active ? 'Ready' : 'Not set'}</b></div>
    <p className="muted small">It lets you set a new password if you forget yours. Without one, only support can help. Changing your password cancels it.</p>
    {code ? <NewRecoveryCode code={code} onSaved={() => setCode('')} /> : <form onSubmit={(e) => { e.preventDefault(); void create(); }}>
      <div className="field"><label>Current password<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></label></div>
      <button className="btn btn-red btn-sm" disabled={busy || !password}>{status.active ? 'Replace recovery code' : 'Create recovery code'}</button>
    </form>}
  </section>;
}
