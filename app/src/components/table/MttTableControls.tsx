import { prizeAmount } from '../../lib/tournamentPrizes';
import { playMoney } from '../../lib/tournamentMoney';
import './mtt-controls.css';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { addonPillLabel, addonPillOpen, formatReloadPrice } from '../../lib/tourney-reloads';
import { clockLabel } from '../../game/turnClock';
import { appLocale } from '../../lib/appLocale';

type Props = {
  tournament: any;
  tableDealActive: boolean;
  me: any;
  seats: any[];
  userId: number;
  walletKind?: string;
  /** The server's clock, for the time left on a deal vote. */
  serverNow?: number;
  onNotice?: (title: string, body: string, kind?: 'info' | 'error' | 'success') => void;
  /** Legacy managed tournaments still sell add-ons through the table socket. */
  onSocketAddon?: (key: string) => void;
};

/**
 * Interactive in-table GGPoker MTT controls (Desktop & Mobile responsive):
 * - Rebuy button (when stack <= startingStack during rebuy window)
 * - Add-On button (during add-on break)
 * - N-Stack Reserve Stack deploy button
 * - Generalized MTT Final Table ICM Deal / Chop panel
 * - Featured Final Table stack-order seat picker
 */
export function MttTableControls({ tournament, tableDealActive, me, seats, userId, walletKind, serverNow, onNotice, onSocketAddon }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  // A top-up keeps its key until the server has answered it, so a retry after a lost response
  // is the same purchase, not a second one.
  const topUpKey = useRef<string | null>(null);
  const phase = tournament?.deal?.phase;
  const previousVote = useRef<string | null>(null);
  useEffect(() => {
    if (previousVote.current === tournament?.id && phase === 'idle') {
      onNotice?.('Tournament', 'Deal declined or expired. Play resumes.', 'info');
    }
    previousVote.current = phase === 'proposing' ? tournament.id : null;
  }, [phase, tournament?.id, onNotice]);
  if (!tournament?.id || !me) return null;

  const id = tournament.id as string;
  // Deal amounts (prize pool shares) follow the table's wallet kind.
  const fmt = (n: number) => prizeAmount(n, walletKind, playMoney);
  // These buttons use the GG tournament routes; older formats reload through the table socket.
  const ggReloads = tournament.reloadVia === 'tournament';
  const rebuyPrice = formatReloadPrice(Number(tournament.rebuyCost) || 0, tournament.reloadCurrency, playMoney);
  const addonPrice = (Number(tournament.addonCost) || 0) + (Number(tournament.addonFee) || 0);
  const addonLabel = addonPillLabel(Number(tournament.addonChips), addonPrice, tournament.reloadCurrency, playMoney);
  const canRebuy = ggReloads && rebuyPrice != null && !!tournament.rebuyOpen && Number(me.stack) <= Number(tournament.startingStack || 10_000);
  const socketReloads = tournament.reloadVia === 'socket';
  const addonUntil = socketReloads ? tournament.addonUntil : tournament.breakUntil;
  const canAddon = addonLabel != null && (ggReloads || (socketReloads && !!onSocketAddon)) && addonPillOpen({
    addonOpen: !!tournament.addonOpen, addonTaken: !!me.addonTaken, chips: Number(tournament.addonChips) || 0,
    stack: (Number(me.stack) || 0) + (Number(me.pendingChips) || 0),
    breakUntil: Number(addonUntil) || null, now: typeof serverNow === 'number' ? serverNow : Date.now(),
  });
  // A busted player's button answers the same offer as the prompt (charged once); any other
  // rebuy is a deliberate top-up of its own. The add-on is one decision per break.
  const rebuyKey = () => {
    if (Number(me.stack) <= 0 && Number(me.rebuyOfferUntil) > 0) return `bust-${me.rebuyOfferUntil}`;
    topUpKey.current ??= `topup-${crypto.randomUUID()}`;
    return topUpKey.current;
  };
  const rebuy = async () => {
    try {
      await api.tournamentRebuy(id, rebuyKey());
      topUpKey.current = null; // done: the next top-up is a new decision
    } catch (e: any) {
      // The server answered no: that decision is over. No answer (network): keep the key.
      if (typeof e?.status === 'number' && e.status >= 400 && e.status < 500) topUpKey.current = null;
      throw e;
    }
  };
  const addonKey = `break-${Number(addonUntil) || 0}`;
  const reserves = Number(me.reserveStacks) || 0;
  const deal = tournament.deal;
  const dealActive = deal?.phase === 'proposing' || deal?.phase === 'pending' || deal?.dealMade;
  const showDeal = !tableDealActive && !tournament.goDealAvailable && (dealActive || tournament.dealAvailable);
  const myTurnToPickSeat = !!tournament.fft?.seatPickActive && tournament.fft?.pickQueue?.[0]?.id === userId;

  if (!canRebuy && !canAddon && reserves <= 0 && !showDeal && !myTurnToPickSeat) return null;

  const run = async (key: string, fn: () => Promise<any>, okMsg?: string) => {
    setBusy(key);
    try {
      await fn();
      if (okMsg) onNotice?.('Tournament', okMsg, 'info');
    } catch (e: any) {
      onNotice?.('Tournament', e?.message || 'Action failed', 'error');
    } finally {
      setBusy(null);
    }
  };

  const optedIn = deal?.optIns?.includes(userId);
  const voteMsLeft = typeof deal?.voteEndsAt === 'number' && typeof serverNow === 'number' ? Math.max(0, deal.voteEndsAt - serverNow) : null;
  const accepted = deal?.accepts?.includes(userId);
  // The server lets a finalist swap with anyone whose seat is not locked by an earlier pick.
  const lockedSeats = new Set<number>(tournament.fft?.lockedSeats || []);
  const openSeats = (seats || []).filter((s) => s.id === userId || !lockedSeats.has(s.seat));

  return (
    <aside className="mtt-ctrl-dock" aria-label="Tournament controls">
      <div className="mtt-ctrl-row">
        {canRebuy && (
          <button
            type="button"
            className="mtt-ctrl-btn tone-emerald"
            disabled={busy !== null}
            onClick={() => void run('rebuy', rebuy, `Rebuy added (+${Number(tournament.rebuyChips || tournament.startingStack).toLocaleString(appLocale())} chips)`)}
          >
            {busy === 'rebuy' ? 'Rebuying…' : `Rebuy +${Number(tournament.rebuyChips || tournament.startingStack).toLocaleString(appLocale())} chips · Fee ${rebuyPrice}`}
          </button>
        )}
        {canAddon && (
          <button
            type="button"
            className="mtt-ctrl-btn tone-gold"
            disabled={busy !== null}
            onClick={() => socketReloads ? onSocketAddon?.(addonKey)
              : void run('addon', () => api.tournamentAddon(id, addonKey), `Add-On added (+${Number(tournament.addonChips).toLocaleString(appLocale())} chips)`)}
          >
            {busy === 'addon' ? 'Adding…' : addonLabel}
          </button>
        )}
        {reserves > 0 && (
          <button
            type="button"
            className="mtt-ctrl-btn tone-cyan"
            disabled={busy !== null}
            onClick={() => void run('stack', () => api.tournamentAddStack(id, 1), 'Reserve stack added to play')}
          >
            {busy === 'stack' ? 'Adding stack…' : `Add Stack (${reserves} reserve${reserves === 1 ? '' : 's'})`}
          </button>
        )}
      </div>

      {myTurnToPickSeat && (
        <div className="mtt-ctrl-card" role="region" aria-label="Featured Final Table seat selection">
          <strong>Featured Final Table · Pick Your Seat</strong>
          <small>Choose any seat not yet picked before play resumes:</small>
          <div className="mtt-seat-picks">
            {openSeats.map((s) => (
              <button
                key={s.seat}
                type="button"
                className="mtt-ctrl-btn tone-gold"
                disabled={busy !== null}
                onClick={() => void run('seat', () => api.tournamentPickSeat(id, s.seat), `Moved to Seat ${s.seat + 1}`)}
              >
                Seat {s.seat + 1}{s.id === userId ? ' (Current)' : s.empty ? '' : ' (Swap)'}
              </button>
            ))}
          </div>
        </div>
      )}

      {showDeal && deal && (
        <div className="mtt-ctrl-card" role="region" aria-label="Final table ICM deal">
          {deal.dealMade ? (
            <>
              <strong>🤝 ICM Deal Agreed</strong>
              <div className="mtt-deal-list">
                {(deal.splits || []).map((s: any) => (
                  <div key={s.id} className={s.id === userId ? 'me' : ''}>
                    <span>{s.id === userId ? 'You' : s.nick}</span>
                    <b className="gold">{fmt(s.amount)}</b>
                  </div>
                ))}
              </div>
              <small>Payouts locked — play continues for the trophy.</small>
            </>
          ) : deal.phase === 'proposing' && deal.splits ? (
            <>
              <strong>Final Table Paused · ICM Deal</strong>
              {voteMsLeft != null && <small role="timer" aria-label={`Time left to answer: ${clockLabel(voteMsLeft)}`}>Answer within {clockLabel(voteMsLeft)}. Without every answer the deal lapses and play resumes.</small>}
              <div className="mtt-deal-list">
                {deal.splits.map((s: any) => (
                  <div key={s.id} className={s.id === userId ? 'me' : ''}>
                    <span>{s.id === userId ? 'You' : s.nick} ({Number(s.stack).toLocaleString(appLocale())})</span>
                    <b className="gold">{fmt(s.amount)}</b>
                  </div>
                ))}
              </div>
              <div className="mtt-ctrl-row">
                <button
                  type="button"
                  className="mtt-ctrl-btn tone-emerald"
                  disabled={busy !== null || accepted}
                  onClick={() => void run('deal-acc', () => api.mttDeal(id, 'accept'))}
                >
                  {accepted ? `Accepted (${deal.accepts.length}/${deal.needed})` : 'Accept ICM Split'}
                </button>
                <button
                  type="button"
                  className="mtt-ctrl-btn tone-crimson"
                  disabled={busy !== null}
                  onClick={() => void run('deal-rej', () => api.mttDeal(id, 'reject'))}
                >
                  Decline
                </button>
              </div>
            </>
          ) : (
            <button
              type="button"
              className="mtt-ctrl-btn tone-gold"
              disabled={busy !== null}
              onClick={() => void run('deal-opt', () => api.mttDeal(id, optedIn ? 'withdraw' : 'request'), optedIn ? 'Deal request withdrawn' : 'Deal requested')}
            >
              {optedIn
                ? `Cancel Deal Request (${deal.optIns.length}/${deal.needed})`
                : `Make a Deal (${deal.optIns.length}/${deal.needed})`}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
