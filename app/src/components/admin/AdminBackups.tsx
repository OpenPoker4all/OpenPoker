// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { backupTiles, fileSize, lossText, type HostBackup, type RestoreLoss } from '../../lib/adminHost';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { AdminRestore } from '../AdminRestore';
import { AdminSnapshots } from '../AdminSnapshots';
import { HostConfirm, HostRequests, useHost, type HostControls } from './HostRequests';

function QueuedRestore({ controls }: { controls: HostControls }) {
  const { host, busy, act } = controls;
  const pending = host?.pendingRestore;
  const queuedAt = pending?.queuedAt;
  const [loss, setLoss] = useState<RestoreLoss | null>(null);
  const [error, setError] = useState('');
  const [confirming, setConfirming] = useState(false);
  const lastRead = useRef(0);
  /** Reads what the restore would remove right now. False if that failed or a later read replaced it. */
  const readLoss = useCallback(async () => {
    const read = ++lastRead.current;
    setLoss(null); setError('');
    try {
      const value = await api.admin.pendingRestorePreview();
      if (read !== lastRead.current) return false;
      setLoss(value);
      return true;
    } catch (e: unknown) {
      if (read === lastRead.current) setError(e instanceof Error ? e.message : 'Try again.');
      return false;
    }
  }, []);
  useEffect(() => {
    setConfirming(false);
    if (queuedAt) void readLoss();
    return () => { lastRead.current++; };
  }, [queuedAt, readLoss]);
  if (!host || !pending) return null;
  const isFree = host.reporting && !host.waiting && !host.open && !host.state?.busySince;
  const apply = async (reason: string) => { if (await act('The restore is waiting to start', () => api.admin.hostApplyRestore(pending.queuedAt, reason))) setConfirming(false); };
  // People keep playing while a restore waits, so the confirmation always shows counts read when it opens.
  const confirm = async () => { if (await readLoss()) setConfirming(true); };
  const effect = loss ? lossText(loss) : error ? `What it would remove could not be read: ${error}` : 'Reading what it would remove…';
  return (
    <>
      <div className="admin-card host-note is-problem" role="status">
        <strong>A restore is queued ({fileSize(pending.size)}, {fmtLocalDate(pending.queuedAt)})</strong>
        <p>{effect} It is applied at the next restart, whatever causes that restart.</p>
        <div className="row">
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => void act('The queued restore was removed', api.admin.cancelRestore)}>Remove it</button>
          <button className="btn btn-red btn-sm" disabled={busy || !isFree || (!loss && !error)} onClick={() => void confirm()}>Restart and apply…</button>
        </div>
      </div>
      {confirming && isFree && loss && (
        <HostConfirm title="Restart and apply the restore" button="Apply restore" wait={host.waitMinutes} busy={busy} onSend={(reason) => void apply(reason)} onClose={() => setConfirming(false)}>
          <p>{effect}</p>
          <p>A backup is made first, and the replaced database is kept on the server.</p>
        </HostConfirm>
      )}
    </>
  );
}

function Copies({ title, copies }: { title: string; copies: HostBackup[] }) {
  return (
    <details className="admin-card">
      <summary>{title}: {copies.length}</summary>
      <ul className="host-copies">{copies.map((copy) => <li key={copy.name}><span>{fmtLocalDate(copy.at)}</span><span>{fileSize(copy.size)}</span><span className="muted">{copy.name}</span></li>)}</ul>
    </details>
  );
}

/** Where every copy is and how old, whether one can really be restored, and the restore itself. */
export function AdminBackups() {
  const controls = useHost();
  const { host, busy, act } = controls;
  const state = host?.state ?? null;
  const isFree = Boolean(host?.reporting && !host.waiting && !host.open && !state?.busySince);
  return (
    <>
      <div className="between host-heading">
        <h2 className="admin-title">Backups</h2>
        <div className="row">
          <button className="btn btn-ghost btn-sm" disabled={!isFree || busy} onClick={() => void act('Test asked for', api.admin.hostRestoreTest)}>Test on a copy</button>
          <button className="btn btn-red btn-sm" disabled={!isFree || busy} onClick={() => void act('Backup asked for', api.admin.hostBackup)}>Back up now</button>
        </div>
      </div>
      <HostRequests {...controls} />
      {state && (
        <>
          <div className="host-tiles">
            {backupTiles(state).map((tile) => (
              <div key={tile.label} className={`admin-card host-tile ${tile.ok ? 'is-ok' : 'is-problem'}`}>
                <span>{tile.label}</span>
                <strong>{tile.value}</strong>
                <p>{tile.ok ? '' : 'Needs attention. '}{tile.note}</p>
              </div>
            ))}
          </div>
          <p className="muted small">{fileSize(state.disk.free)} of {fileSize(state.disk.total)} is free on the game server. These copies are encrypted; only the owner's Mac can open them. To use one, open it there and upload it below.</p>
          <div className="host-lists">
            <Copies title="Hourly copies" copies={state.backups.hourly} />
            <Copies title="Daily copies" copies={state.backups.daily} />
            <details className="admin-card">
              <summary>Restore tests: {state.restoreTests.length}</summary>
              <ul className="host-copies">{state.restoreTests.map((test) => <li key={test.at + test.kind}><span>{fmtLocalDate(test.at)}</span><span className={test.ok ? 'host-passed' : 'history-problems'}>{test.ok ? 'Passed' : 'Failed'}</span><span className="muted">{test.message}</span></li>)}</ul>
            </details>
          </div>
        </>
      )}
      <QueuedRestore controls={controls} />
      <AdminSnapshots onQueued={controls.reload} />
      <h3 className="host-upload-title">Restore an uploaded file</h3>
      <p className="muted small">A database file opened on the owner's Mac with tools/backup-decrypt.sh, or a downloaded snapshot. It is checked and queued; nothing changes until it is applied.</p>
      <AdminRestore onQueued={controls.reload} />
    </>
  );
}
