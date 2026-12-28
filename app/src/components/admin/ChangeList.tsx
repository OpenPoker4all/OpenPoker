// SPDX-License-Identifier: AGPL-3.0-only
import type { Changes } from '../../lib/admin-find-api';
import { plainName, plainValue } from '../../lib/timelineText';

/** "Small blind 1.00 → 2.00", one line per field. */
export function ChangeList({ changes, inWholeChips = false }: { changes: Changes; inWholeChips?: boolean }) {
  return (
    <ul className="change-list">
      {Object.entries(changes).map(([field, { from, to }]) => (
        <li key={field}><span>{plainName(field)}</span> {from !== null && <><s translate="no">{plainValue(field, from, inWholeChips)}</s> <span aria-hidden="true">→</span> </>}<b translate="no">{plainValue(field, to, inWholeChips)}</b></li>
      ))}
    </ul>
  );
}
