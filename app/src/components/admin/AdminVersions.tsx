// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { adminFindApi, type Version, type VersionKind, type VersionList } from '../../lib/admin-find-api';
import { useI18n } from '../../lib/i18n';
import { useApp } from '../../lib/store';
import { plainName, plainValue } from '../../lib/timelineText';
import { ChangeList } from './ChangeList';

const EVENTS: Record<Version['event'], string> = { saved: 'Saved', created: 'Created', deleted: 'Deleted', before: 'Before the first recorded change' };
const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Unknown error');

/** Every recorded version of one thing, and a button that saves an old one again. */
export function AdminVersions({ kind, id, hasUnsavedForm, onPutBack }: { kind: VersionKind; id: string; hasUnsavedForm: boolean; onPutBack: () => void }) {
  const { toast } = useApp();
  const { t } = useI18n();
  const [list, setList] = useState<VersionList | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const turn = ++latest.current;
    try {
      const next = await adminFindApi.versions(kind, id);
      if (turn === latest.current) { setList(next); setError(''); }
    } catch (e: unknown) { if (turn === latest.current) setError(errorText(e)); }
  }, [kind, id]);
  useEffect(() => { void load(); }, [load]);

  const putBack = async (version: Version) => {
    if (!list) return;
    const lines = Object.entries(version.putBack).map(([field, { from, to }]) => `${plainName(field)}: ${plainValue(field, from, list.wholeChips)} → ${plainValue(field, to, list.wholeChips)}`);
    if (!window.confirm(`${t('Put this version back?')}\n\n${lines.join('\n')}`)) return;
    setBusy(version.id);
    try {
      await adminFindApi.putBack(kind, id, version.id, list.latest);
      toast({ kind: 'success', title: 'Version put back' });
      onPutBack();
    } catch (e: unknown) { toast({ kind: 'error', title: 'Not put back', body: errorText(e) }); }
    await load();
    setBusy(null);
  };

  if (error) return <p className="own-notice err" role="alert"><span>The versions could not be loaded.</span> <span>{error}</span> <button type="button" className="btn btn-ghost btn-sm" onClick={() => void load()}>Retry</button></p>;
  if (!list) return <p className="muted">Loading…</p>;
  return (
    <section aria-label="Versions">
      {list.blocked && <p className="own-notice">{list.blocked}</p>}
      {hasUnsavedForm && <p className="own-notice">The open form has changes that are not saved. Save or undo them before putting a version back.</p>}
      {!list.versions.length && <p className="muted">No change has been recorded yet.</p>}
      <ol className="timeline">
        {list.versions.map((version) => {
          const differs = Object.keys(version.putBack).length > 0;
          return (
            <li key={version.id}>
              <time dateTime={version.at ?? undefined}>{version.at ? fmtLocalDate(version.at) : '—'}</time>
              <div>
                <b>{EVENTS[version.event]}</b>{version.actor && <> <span>by</span> <span translate="no">{version.actor}</span></>}
                {version.changes === null ? <small>What it was before is not recorded.</small> : <ChangeList changes={version.changes} inWholeChips={list.wholeChips} />}
                {!list.blocked && !hasUnsavedForm && differs && <button type="button" className="btn btn-ghost btn-sm" disabled={busy !== null} onClick={() => void putBack(version)}>{busy === version.id ? 'Saving…' : 'Put this version back'}</button>}
                {!differs && version.event !== 'deleted' && version.changes !== null && <small>Same as now.</small>}
              </div>
            </li>
          );
        })}
      </ol>
      {!list.isComplete && list.versions.length > 0 && <p className="muted small">Older versions are not recorded.</p>}
    </section>
  );
}
