// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react';
import { adminControlApi, type StaffMember } from '../../lib/admin-control-api';
import { STAFF_ROLE_NAMES, STAFF_ROLE_TEXT } from '../../lib/adminForms';
import { fmtLocalDate } from '../../lib/admin-owner-api';
import { useApp } from '../../lib/store';
import { errorText, useLoaded } from '../../lib/useLoaded';
import { LoadState } from './LoadState';
import { StaffDialog } from './StaffDialog';
import '../../admin-control.css';

type RowProps = { person: StaffMember; isBusy: boolean; onPlayer: (id: number) => void; onChange: () => void; onReview: () => void };

function Person({ person, isBusy, onPlayer, onChange, onReview }: RowProps) {
  return (
    <li className="staff-person">
      <div>
        <p><button type="button" className="ma-text-button" translate="no" onClick={() => onPlayer(person.id)}>{person.nick}</button> <span className="own-badge">{STAFF_ROLE_NAMES[person.role] ?? person.role}</span>
          {person.banned && <span className="own-badge err">Banned</span>}{person.isReviewDue && <span className="own-badge warn">Check is due</span>}</p>
        <p className="small">{STAFF_ROLE_TEXT[person.role]}</p>
        <p className="muted small">
          <span>Access ends</span>: {person.until ? fmtLocalDate(person.until) : <span>No end</span>} · <span>Last action</span>: {person.last_action ? fmtLocalDate(person.last_action) : <span>None yet</span>}
          {person.reviewed_by && <> · <span>Last checked</span>: {fmtLocalDate(person.reviewed_at)} <span translate="no">{person.reviewed_by}</span></>}
        </p>
      </div>
      <div className="own-actions">
        {person.isReviewDue && <button type="button" className="btn btn-gold btn-sm" disabled={isBusy} onClick={onReview}>Still needed</button>}
        <button type="button" className="btn btn-ghost btn-sm" disabled={isBusy} onClick={onChange}>Change</button>
      </div>
    </li>
  );
}

/** Admin console "Team": who has staff access, what it opens, when it ends, and the monthly check. */
export function AdminTeam({ onPlayer, onChanged, onFindPerson }: { onPlayer: (id: number) => void; onChanged: () => void; onFindPerson: () => void }) {
  const { toast } = useApp();
  const { data, error, reload } = useLoaded(adminControlApi.staff);
  const [changing, setChanging] = useState<StaffMember | null>(null);
  const [isBusy, setBusy] = useState(false);
  const review = async (person: StaffMember) => {
    setBusy(true);
    try { await adminControlApi.reviewStaff(person.id); toast({ kind: 'success', title: 'Access confirmed', body: person.nick }); }
    catch (e: unknown) { toast({ kind: 'error', title: 'Failed', body: errorText(e) }); }
    await reload(); onChanged(); setBusy(false);
  };
  const waitingFirst = [...(data?.staff ?? [])].sort((a, b) => Number(b.isReviewDue) - Number(a.isReviewDue));
  return (
    <>
      <div className="own-header">
        <div><h2 className="admin-title">Team</h2><p className="own-sub">Everyone who helps run OpenPlayers without being an administrator. Once a month, check that each person still needs their access.</p></div>
        <button type="button" className="btn btn-gold btn-sm" onClick={onFindPerson}>Add someone</button>
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data?.staff.length === 0 && <p className="muted">Nobody has a staff role yet. Find the person under Users, then choose Make staff.</p>}
      <ul className="control-facts">{waitingFirst.map((person) => <Person key={person.id} person={person} isBusy={isBusy} onPlayer={onPlayer} onChange={() => setChanging(person)} onReview={() => void review(person)} />)}</ul>
      {changing && <StaffDialog person={{ ...changing, staff_role: changing.role }} onDone={() => { void reload(); onChanged(); }} onClose={() => setChanging(null)} />}
    </>
  );
}
