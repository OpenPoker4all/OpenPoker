import type { Toast } from './store';

/**
 * An admin action that threw. Admin panels label actions by their outcome ("Membership granted"),
 * so the failure gets its own title and never reuses that success label.
 */
export function actionFailedToast(label: string, error: unknown): Omit<Toast, 'id'> {
  const message = (error as { message?: unknown } | null)?.message;
  return { kind: 'error', title: 'Action failed', body: typeof message === 'string' && message ? message : `${label} did not complete.` };
}

/** POST /api/admin/nervixpay/reconcile answers 200 with ok: false when either side failed. */
export type ReconcileResult = { ok: boolean; creatorSettled: number; clubSettled: number; creatorError?: string | null; clubError?: string | null };

/** Why a reconciliation run failed, with what it still settled; null when it succeeded. */
export function reconcileFailure(res: ReconcileResult): string | null {
  if (res.ok) return null;
  const errors = [res.creatorError, res.clubError].filter(Boolean).join(' · ') || 'Reconciliation did not complete';
  return `${errors}. Creator orders settled: ${res.creatorSettled} · Club orders settled: ${res.clubSettled}`;
}
