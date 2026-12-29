// SPDX-License-Identifier: AGPL-3.0-only

/** "Loading…" before the first answer, and a failure that can be tried again. */
export function LoadState({ error, isEmpty, onRetry }: { error: string; isEmpty: boolean; onRetry: () => void }) {
  if (error) return <p className="own-notice err" role="alert"><span>This could not be loaded.</span> <span>{error}</span> <button type="button" className="btn btn-ghost btn-sm" onClick={onRetry}>Retry</button></p>;
  return isEmpty ? <p className="muted">Loading…</p> : null;
}
