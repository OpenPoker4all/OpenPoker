// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useApp } from '../../lib/store';
import { appLocale } from '../../lib/appLocale';
import { HOST_ACTIONS, shortSha, type HostSummary } from '../../lib/adminHost';

const REFRESH_MS = 10_000;
const clock = (at: string) => new Date(at).toLocaleTimeString(appLocale(), { hour: '2-digit', minute: '2-digit' });

/** Loads the host's report, keeps it fresh, and sends requests; every page of the host shares this. */
export function useHost() {
  const { toast } = useApp();
  const [host, setHost] = useState<HostSummary | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { setHost(await api.admin.host()); setError(''); }
    catch (e: unknown) { setError(e instanceof Error ? e.message : 'Try again.'); }
  }, []);
  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load]);
  /** Resolves to whether it worked. */
  const act = useCallback(async (done: string, work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); toast({ kind: 'success', title: done }); return true; }
    catch (e: unknown) { toast({ kind: 'error', title: 'Not done', body: e instanceof Error ? e.message : 'Try again.' }); return false; }
    finally { setBusy(false); void load(); }
  }, [toast, load]);
  return { host, error, busy, act, reload: load };
}
export type HostControls = ReturnType<typeof useHost>;

/** What is waiting, running or just finished on the server. */
export function HostRequests({ host, error, busy, act }: HostControls) {
  const { user } = useApp();
  if (!host) return <p className="muted small" role={error ? 'alert' : undefined}>{error ? `The server's report could not be loaded: ${error}` : 'Loading…'}</p>;
  const { waiting, open, state } = host;
  const last = state?.request;
  return (
    <>
      {error && <p className="history-problems small" role="alert">This page is not up to date: {error}</p>}
      {!host.reporting && (
        <div className="admin-card host-note is-problem" role="alert">
          <strong>The server's helper is not reporting</strong>
          <p>{state ? 'What you see below is its last report. Requests are refused until it answers again.' : 'It has not been set up here yet. Releases and backups still run, but this page cannot show or start them.'}</p>
        </div>
      )}
      {waiting && (
        <div className="admin-card host-note is-waiting" role="status">
          <strong>{HOST_ACTIONS[waiting.action]}{waiting.target ? ` to ${shortSha(waiting.target)}` : ''} starts at {clock(waiting.startsAt)}</strong>
          <p>Asked by {waiting.actor}: {waiting.reason}</p>
          <div className="row">
            <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act('Cancelled', () => api.admin.hostCancel(waiting.id))}>Cancel it</button>
            {user && user.id !== waiting.actorId && <button className="btn btn-red btn-sm" disabled={busy} onClick={() => void act('Started', () => api.admin.hostStart(waiting.id))}>Start now</button>}
          </div>
        </div>
      )}
      {open && <div className="admin-card host-note is-waiting" role="status"><strong>{HOST_ACTIONS[open.action]}: {open.status === 'sent' ? 'waiting for the server, up to a minute' : 'running'}</strong></div>}
      {!open && state?.busySince && <div className="admin-card host-note is-waiting" role="status"><strong>The server is running its weekly test</strong></div>}
      {!open && last && last.status !== 'running' && (
        <p className={`small ${last.status === 'done' ? 'muted' : 'history-problems'}`} role="status">
          Last request, {HOST_ACTIONS[last.action].toLowerCase()}: {last.status}{last.finishedAt ? ` at ${clock(last.finishedAt)}` : ''}. {last.message}
        </p>
      )}
    </>
  );
}

/** A critical request: what it does, why it is needed, and when it starts. */
export function HostConfirm({ title, children, button, wait, busy, onSend, onClose }: {
  title: string; children: React.ReactNode; button: string; wait: number; busy: boolean; onSend: (reason: string) => void; onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  return (
    <form className="admin-card host-confirm" onSubmit={(e) => { e.preventDefault(); onSend(reason.trim()); }}>
      <h3>{title}</h3>
      {children}
      <p className="muted small">It starts in {wait} minutes, or as soon as another administrator approves it. Anyone here can cancel it until then.</p>
      <label className="small">Reason
        <input className="admin-input" autoFocus required minLength={5} maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        <button type="submit" className="btn btn-red btn-sm" disabled={busy || reason.trim().length < 5}>{button}</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={busy} onClick={onClose}>Close</button>
      </div>
    </form>
  );
}
