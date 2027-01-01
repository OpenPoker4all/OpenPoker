import { playMoney } from '../../lib/tournamentMoney';
import { useState } from 'react';
import { api } from '../../lib/api';
import { rebuyPromptText } from '../../lib/tourney-reloads';

type Props = {
  tournament: any;
  me: any;
  bb: number;
  /** When the table deals on without this player (server clock, ms). Also names this offer. */
  until: number;
  now: number;
  onDecline: () => void;
  onNotice: (title: string, body: string, kind?: 'info' | 'error' | 'success') => void;
};

/**
 * After a bust in the rebuy period, GG asks right away: rebuy with a fresh stack, or decline.
 * The table shows it while the offer is open; it closes on its own when the time runs out or the
 * rebuy lands (here or in another tab).
 */
export function TourneyRebuyPrompt({ tournament, me, bb, until, now, onDecline, onNotice }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refused, setRefused] = useState(false);
  const text = rebuyPromptText({
    chips: Number(tournament.rebuyChips || tournament.startingStack) || 0,
    bb: Number(bb) || 0,
    cost: Number(tournament.rebuyCost) || 0,
    rebuysUsed: Number(me?.rebuysUsed) || 0,
    rebuyMax: Number(tournament.rebuyMax) || 0,
  }, tournament.reloadCurrency, playMoney);
  if (!text) return null;
  const secondsLeft = Math.max(0, Math.ceil((until - now) / 1000));

  const decline = async () => {
    setBusy(true);
    try {
      await api.declineTournamentRebuy(String(tournament.id), until);
      onDecline();
    } catch (e: any) {
      if (e?.status === 409) onDecline();
      else setError(e?.message || 'Could not decline rebuy');
    } finally { setBusy(false); }
  };

  const rebuy = async () => {
    setBusy(true); setError('');
    try {
      // The offer's deadline names the decision: a retry or another tab is charged once.
      await api.tournamentRebuy(String(tournament.id), `bust-${until}`);
      onNotice('Tournament', `Rebuy added (+${text.chips} chips)`, 'info');
    } catch (e: any) {
      setError(e?.message || 'Rebuy failed');
      // The server said no for good (period closed, cap reached, time out): no second try.
      if (e?.status === 409 || e?.status === 400) setRefused(true);
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop">
      <div className="modal tourney-rebuy" role="dialog" aria-label="Rebuy" style={{ width: 360 }}>
        <div className="modal-head"><h3>You're out of chips</h3></div>
        <div className="modal-body">
          <p style={{ margin: '0 0 12px', lineHeight: 1.5 }}>{text.startLine}</p>
          <div className="between"><span className="muted small">Rebuy fee</span><b className="gold">{text.fee}</b></div>
          <div className="between"><span className="muted small">Chips</span><b>{text.chips}</b></div>
          <div className="between"><span className="muted small">Rebuys left</span><b>{text.left}</b></div>
          <p className="muted small" style={{ color: '#ffd98a', marginTop: 12 }}>{secondsLeft}s to decide before the next hand.</p>
          {error && <p className="small" style={{ color: '#ff8a8a' }}>{error}</p>}
        </div>
        <div className="modal-foot">
          <button className="btn btn-dark" onClick={decline} disabled={busy}>{refused ? 'Close' : 'Decline'}</button>
          <button className="btn btn-gold" onClick={rebuy} disabled={busy || refused}>{busy ? 'Please wait…' : `Rebuy ${text.fee}`}</button>
        </div>
      </div>
    </div>
  );
}
