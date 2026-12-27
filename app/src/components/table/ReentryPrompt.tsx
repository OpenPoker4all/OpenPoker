import { playMoney } from '../../lib/tournamentMoney';
import { useState } from 'react';
import { api, getToken } from '../../lib/api';
import { reentryPromptText, type ReentryOffer } from '../../lib/reentry';

type Props = {
  offer: ReentryOffer & { tournamentId: string };
  walletKind?: string;
  onSeated: (tableId: string) => void;
  onClose: () => void;
};

/** After a bust in a re-entry event during late registration: buy the next entry, or leave. */
export function ReentryPrompt({ offer, walletKind, onSeated, onClose }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { entryLine, price } = reentryPromptText(offer, walletKind, playMoney);

  const reenter = async () => {
    setBusy(true); setError('');
    try {
      await api.registerTourney(offer.tournamentId);
      const r = await fetch(`/api/tournaments/${encodeURIComponent(offer.tournamentId)}/play`, { method: 'POST', headers: { authorization: `Bearer ${getToken()}` } }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      onSeated(r.tableId);
    } catch (e: any) {
      setError(e?.message || 'Re-entry failed');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Re-enter tournament" onClick={(e) => e.stopPropagation()} style={{ width: 360 }}>
        <div className="modal-head"><h3>You're out — re-enter?</h3></div>
        <div style={{ padding: '4px 0 12px', lineHeight: 1.6 }}>
          <div>Late registration is still open.</div>
          <div><b>{entryLine}</b> · <b className="gold">{price}</b></div>
          <div style={{ opacity: .75, fontSize: 13 }}>You start again with a full starting stack.</div>
          {error && <div style={{ color: '#ff8a8a', marginTop: 6 }}>{error}</div>}
        </div>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
          <button className="btn btn-sm" onClick={onClose} disabled={busy}>Not now</button>
          <button className="btn btn-gold btn-sm" onClick={reenter} disabled={busy}>{busy ? 'Re-entering…' : 'Re-enter'}</button>
        </div>
      </div>
    </div>
  );
}
