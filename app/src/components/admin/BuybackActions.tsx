import { adminOwnerApi } from '../../lib/admin-owner-api';
import { buybackActions } from '../../lib/buybackActions';

type Props = {
  row: { id: string; state: string; processing_at?: string | null };
  busy: boolean;
  reason: string;
  run: (label: string, action: () => Promise<void>) => Promise<void>;
  onResolved?: () => void;
};

export function BuybackActions({ row, busy, reason, run, onResolved }: Props) {
  const actions = buybackActions(row);
  if (!actions.length) return row.state === 'requested' ? <span className="muted small">Awaiting organizer</span> : null;
  return (
    <div className="row" style={{ gap: 4 }}>
      {actions.map(({ resolution, label, success }) => (
        <button key={resolution} type="button" className={`btn btn-${resolution === 'paid' ? 'gold' : 'ghost'} btn-sm`}
          disabled={busy} onClick={() => void run(success, async () => {
            await adminOwnerApi.stuckResolveBuyback(row.id, resolution, reason);
            onResolved?.();
          })}>{label}</button>
      ))}
    </div>
  );
}
