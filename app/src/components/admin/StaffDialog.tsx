// SPDX-License-Identifier: AGPL-3.0-only
import { FormEvent, useLayoutEffect, useRef, useState } from 'react';
import { adminControlApi } from '../../lib/admin-control-api';
import { STAFF_ROLE_NAMES, STAFF_ROLE_TEXT } from '../../lib/adminForms';
import type { StaffRole } from '../../lib/api';
import { useApp } from '../../lib/store';
import { errorText } from '../../lib/useLoaded';
import '../../admin-control.css';

const TERMS: [number, string][] = [[1, '1 day'], [7, '7 days'], [30, '30 days'], [90, '90 days'], [365, '1 year'], [0, 'No end']];
const DEFAULT_DAYS = 90;
const KEEP = -1;
const ROLES = Object.keys(STAFF_ROLE_NAMES) as StaffRole[];

type Props = { person: { id: number; nick: string; staff_role?: StaffRole | null }; onDone: () => void; onClose: () => void };

/** Give someone a staff role with an end, change it, or take it away. */
export function StaffDialog({ person, onDone, onClose }: Props) {
  const { toast } = useApp();
  const dialog = useRef<HTMLDialogElement>(null);
  const [role, setRole] = useState<StaffRole>(person.staff_role ?? 'support');
  const [days, setDays] = useState(person.staff_role ? KEEP : DEFAULT_DAYS);
  const [error, setError] = useState('');
  const [isBusy, setBusy] = useState(false);
  // Closing it before it leaves the page gives the focus back to the button that opened it.
  useLayoutEffect(() => { const node = dialog.current; node?.showModal(); return () => node?.close(); }, []);

  const save = async (next: StaffRole | null) => {
    setBusy(true); setError('');
    try {
      await adminControlApi.setStaff(person.id, next, !next || days === KEEP ? undefined : days || null);
      toast({ kind: 'success', title: next ? 'Staff access saved' : 'Staff access removed', body: person.nick });
      onDone(); onClose();
    } catch (e: unknown) { setError(errorText(e)); setBusy(false); }
  };
  const submit = (event: FormEvent) => { event.preventDefault(); void save(role); };

  return (
    <dialog ref={dialog} className="confirm-login sanction-dialog staff-dialog" aria-labelledby="staff-title" onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <form onSubmit={submit}>
        <h3 id="staff-title">{person.staff_role ? 'Change staff role' : 'Make staff'}</h3>
        <p><b translate="no">{person.nick}</b> <span className="muted small">#{person.id}</span></p>
        <fieldset className="staff-roles">
          <legend>What this person will do</legend>
          {ROLES.map((key) => (
            <label key={key}>
              <input type="radio" name="staff-role" value={key} checked={role === key} onChange={() => setRole(key)} />
              <span><b>{STAFF_ROLE_NAMES[key]}</b><small>{STAFF_ROLE_TEXT[key]}</small></span>
            </label>
          ))}
        </fieldset>
        <label className="own-field"><span>Access ends after</span><select value={days} onChange={(e) => setDays(Number(e.target.value))}>{person.staff_role && <option value={KEEP}>Keep the end it has now</option>}{TERMS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <p className="muted small">No role can change balances, settings, roles or backups. Staff need their own private key to connect.</p>
        {error && <p className="own-notice err" role="alert">{error}</p>}
        <div className="confirm-login-actions">
          {person.staff_role && <button type="button" className="btn btn-red" disabled={isBusy} onClick={() => void save(null)}>Take access away</button>}
          <button type="button" className="btn btn-dark" onClick={onClose}>Cancel</button>
          <button className="btn btn-gold" disabled={isBusy}>Save</button>
        </div>
      </form>
    </dialog>
  );
}
