// SPDX-License-Identifier: AGPL-3.0-only
import { RefObject, useEffect } from 'react';

const label = (table: HTMLTableElement) => {
  const names = [...(table.tHead?.rows[0]?.cells ?? [])].map((cell) => cell.textContent?.trim() ?? '');
  for (const body of table.tBodies) for (const row of body.rows) {
    if (row.cells.length !== names.length) continue; // "No results" rows span every column.
    [...row.cells].forEach((cell, index) => { if (cell.dataset.label !== names[index]) cell.dataset.label = names[index]; });
  }
};

/** Copies each column heading onto its cells, so phones can stack a wide table into labelled rows. */
export function useTableLabels(root: RefObject<HTMLElement | null>, ready: boolean) {
  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const labelAll = () => element.querySelectorAll<HTMLTableElement>('table.admin-table').forEach(label);
    labelAll();
    const observer = new MutationObserver(labelAll);
    observer.observe(element, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [root, ready]);
}
