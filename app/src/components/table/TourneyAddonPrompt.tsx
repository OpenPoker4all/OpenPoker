import { playMoney } from '../../lib/tournamentMoney';
import { useState } from 'react';
import { api } from '../../lib/api';
import { addonPromptText } from '../../lib/tourney-reloads';

type Props = {
  tournament: any;
  bb: number;
  /** When the break ends and the add-on closes (server clock, ms). Also names this break. */
  breakUntil: number;
  now: number;
  onAnswered: () => void;
  onNotice: (title: string, body: string, kind?: 'info' | 'error' | 'success') => void;
};

/**
 * At the add-on break GG asks every player with chips right away: take the add-on, or decline.
 * The table shows it while the break runs; it closes on its own when the break ends.
 */
export function TourneyAddonPrompt({ tournament, bb, breakUntil, now, onAnswered, onNotice }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(false);
  const text = addonPromptText({
    chips: Number(tournament.addonChips) || 0,
    bb: Number(bb) || 0,
    cost: Number(tournament.addonCost) || 0,
    fee: Number(tournament.addonFee) || 0,
    breakLeftMs: breakUntil - now,
  }, tournament.reloadCurrency, playMoney);
  if (!text) return null;

  const addon = async () => {
    setBusy(true); setError('');
    try {
      // One add-on per break: the break names the decision, so a retry or another tab is charged once.
      await api.tournamentAddon(String(tournament.id), `break-${breakUntil}`);
      onNotice('Tournament', `Add-on added (+${text.chips} chips)`, 'info');
      onAnswered();
    } catch (e: any) {
      setError(e?.message || 'Add-on failed');
      if (e?.status === 409 || e?.status === 400) setRefused(true);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal tourney-addon" role="dialog" aria-label="Add-on" style={{ width: 360 }}>
        <div className="modal-head"><h3>Add-on available</h3></div>
        <div className="modal-body">
          <p style={{ margin: '0 0 12px', lineHeight: 1.5 }}>{text.addLine}</p>
          <div className="between"><span className="muted small">Add-on fee</span><b className="gold">{text.fee}</b></div>
          <div className="between"><span className="muted small">Chips</span><b>{text.chips}</b></div>
          <div className="between"><span className="muted small">Break time left</span><b>{text.timeLeft}</b></div>
          <p className="muted small" style={{ color: '#ffd98a', marginTop: 12 }}>One add-on per player, only during this break.</p>
          {error && <p className="small" style={{ color: '#ff8a8a' }}>{error}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn btn-dark" onClick={onAnswered} disabled={busy}>{refused ? 'Close' : 'Decline'}</button>
          <button className="btn btn-gold" onClick={addon} disabled={busy || refused}>{busy ? 'Adding…' : `Add-on ${text.fee}`}</button>
        </div>
      </div>
    </div>
  );
}
