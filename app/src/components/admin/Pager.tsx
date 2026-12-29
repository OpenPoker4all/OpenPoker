// SPDX-License-Identifier: AGPL-3.0-only

/** "26–50 of 134 tables" with previous and next buttons. */
export function Pager({ offset, size, total, noun, onOffset }: { offset: number; size: number; total: number; noun: string; onOffset: (offset: number) => void }) {
  return (
    <div className="between admin-pager">
      <span className="muted">{total === 0 ? `0 ${noun}` : `${offset + 1}–${Math.min(offset + size, total)} of ${total} ${noun}`}</span>
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - size))}>‹ Prev</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={offset + size >= total} onClick={() => onOffset(offset + size)}>Next ›</button>
      </div>
    </div>
  );
}

/** Newest-first pages over a growing log. `cursors` holds the `before` row of each older page opened so far. */
export function LogPager({ cursors, lastId, hasMore, onCursors }: { cursors: readonly number[]; lastId?: number; hasMore: boolean; onCursors: (cursors: number[]) => void }) {
  return (
    <div className="between admin-pager">
      <span className="muted">Page {cursors.length + 1}</span>
      <div className="row">
        <button type="button" className="btn btn-ghost btn-sm" disabled={!cursors.length} onClick={() => onCursors(cursors.slice(0, -1))}>‹ Newer</button>
        <button type="button" className="btn btn-ghost btn-sm" disabled={!hasMore || !lastId} onClick={() => lastId && onCursors([...cursors, lastId])}>Older ›</button>
      </div>
    </div>
  );
}
