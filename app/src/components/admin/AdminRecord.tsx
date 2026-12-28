// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import type { TimelineKind, VersionKind } from '../../lib/admin-find-api';
import { useDialogFocus } from '../../lib/useDialogFocus';
import { AdminTimeline } from './AdminTimeline';
import { AdminVersions } from './AdminVersions';

export type RecordRef = { kind: VersionKind; id: string; name?: string };
const TITLES: Record<VersionKind, string> = { table: 'Table', tournament: 'Tournament', mission: 'Mission', banner: 'Promotion', campaign: 'Promotion', settings: 'Game settings', casino: 'Casino settings' };
const hasTimeline = (kind: VersionKind): kind is VersionKind & TimelineKind => kind === 'table' || kind === 'tournament' || kind === 'campaign';

/** The page of one table, event, mission, promotion or settings group: what happened to it, and its versions. */
export function AdminRecord({ record, hasUnsavedForm, onClose, onHand, onPlayer, onChanged }: { record: RecordRef; hasUnsavedForm: boolean; onClose: () => void; onHand: (id: string) => void; onPlayer: (id: number) => void; onChanged: () => void }) {
  const { kind, id, name } = record;
  const [tab, setTab] = useState<'history' | 'versions'>(hasTimeline(kind) ? 'history' : 'versions');
  const dialog = useDialogFocus<HTMLDivElement>(onClose);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide admin-record-modal" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true" aria-label="History and versions" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head"><h3><span>{TITLES[kind]}</span>{name && <> · <span translate="no">{name}</span></>}</h3><button type="button" className="title-icon" aria-label="Close" onClick={onClose}>✕</button></div>
        <div className="modal-body">
          {id && <p className="muted small admin-record-id" translate="no">{id}</p>}
          {hasTimeline(kind) && (
            <div className="own-tabs">
              <button type="button" aria-pressed={tab === 'history'} className={`own-tab${tab === 'history' ? ' is-active' : ''}`} onClick={() => setTab('history')}>History</button>
              <button type="button" aria-pressed={tab === 'versions'} className={`own-tab${tab === 'versions' ? ' is-active' : ''}`} onClick={() => setTab('versions')}>Versions</button>
            </div>
          )}
          {tab === 'history' && hasTimeline(kind) ? <AdminTimeline kind={kind} id={id} onHand={onHand} onPlayer={onPlayer} /> : <AdminVersions kind={kind} id={id} hasUnsavedForm={hasUnsavedForm} onPutBack={onChanged} />}
        </div>
      </div>
    </div>
  );
}
