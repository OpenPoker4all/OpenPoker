// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { api } from '../../lib/api';
import { healthText, shortSha, type HostRelease } from '../../lib/adminHost';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { HostConfirm, HostRequests, useHost } from './HostRequests';

const KINDS: Record<HostRelease['kind'], string> = { release: 'Release', rollback: 'Rollback', rehearsal: 'Rehearsal', earlier: 'Before this list began' };
const COMMIT_URL = 'https://github.com/OpenPoker4all/OpenPoker/commit/';

function Changes({ release }: { release: HostRelease }) {
  const changes = release.changes ?? [];
  if (!changes.length) return <span className="muted">not listed</span>;
  return <details><summary>{changes.length} {changes.length === 1 ? 'change' : 'changes'}</summary><ul>{changes.map((change, i) => <li key={i}>{change}</li>)}</ul></details>;
}

/** Every release with what it changed and how it behaved, and the way back to the one before. */
export function AdminReleases() {
  const controls = useHost();
  const { host, busy, act } = controls;
  const [confirming, setConfirming] = useState(false);
  const state = host?.state;
  const running = state?.releases.find((release) => release.sha === state.running && release.result === 'ok');
  const canGoBack = Boolean(host?.reporting && state?.previous && !host.waiting && !host.open && !state.busySince);
  const goBack = async (reason: string) => {
    if (!state?.previous || !state.running) return;
    const { previous, running: current } = state;
    if (await act('Going back is waiting to start', () => api.admin.hostRollback(previous, current, reason))) setConfirming(false);
  };

  return (
    <>
      <div className="between host-heading">
        <h2 className="admin-title">Releases</h2>
        {state?.previous && <button className="btn btn-ghost btn-sm" disabled={!canGoBack || busy} onClick={() => setConfirming(true)}>Go back to {shortSha(state.previous)}…</button>}
      </div>
      <p className="muted small">New releases start from the owner's Mac, after the tests and a rehearsal on staging. Here you can see them and go back one.</p>
      <HostRequests {...controls} />
      {confirming && canGoBack && state && (
        <HostConfirm title={`Go back from ${shortSha(state.running)} to ${shortSha(state.previous)}`} button="Go back" wait={host!.waitMinutes} busy={busy} onSend={(reason) => void goBack(reason)} onClose={() => setConfirming(false)}>
          <p>The site restarts and is away for about a minute. Running hands are cancelled and players keep their chips. A backup is made first; the database itself is not changed.</p>
          {Boolean(running?.changes?.length) && <><p>These changes go away:</p><ul>{running!.changes!.map((change, i) => <li key={i}>{change}</li>)}</ul></>}
        </HostConfirm>
      )}
      {state && (
        <div className="admin-card" style={{ padding: 0 }}>
          <table className="admin-table host-table">
            <thead><tr><th>Version</th><th>When</th><th>What</th><th>Changes</th><th>Rehearsal</th><th>Errors while it ran</th></tr></thead>
            <tbody>
              {state.releases.map((release, i) => (
                <tr key={`${release.sha}-${release.at}-${i}`}>
                  <td data-label="Version"><a href={COMMIT_URL + release.sha} target="_blank" rel="noreferrer">{shortSha(release.sha)}</a> {release === running && <span className="tag live">Live</span>}</td>
                  <td data-label="When">{release.at ? fmtLocalDate(release.at) : '—'}</td>
                  <td data-label="What">{KINDS[release.kind] ?? release.kind}{release.by ? ` by ${release.by}` : ''} {release.result === 'failed' && <span className="tag red">Failed</span>}</td>
                  <td data-label="Changes"><Changes release={release} /></td>
                  <td data-label="Rehearsal">{release.rehearsal || '—'}</td>
                  <td data-label="Errors">{healthText(host!.health, release.sha)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!state.releases.length && <p className="muted small host-empty">No release has been recorded yet. The next one appears here.</p>}
        </div>
      )}
    </>
  );
}
