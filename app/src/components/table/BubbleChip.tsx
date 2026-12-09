import { bubbleStatus, type PayoutRow } from '../../lib/tournamentPrizes';
import './bubble-chip.css';
import { appLocale } from '../../lib/appLocale';

const COPY = {
  away: (n: number) => ({ title: `${n.toLocaleString(appLocale())} players to the money`, sub: 'Until in the money' }),
  bubble: () => ({ title: 'On the bubble', sub: 'Next player out misses the money' }),
  itm: () => ({ title: 'In the money', sub: 'Every remaining player is paid' }),
} as const;

/**
 * Money-line status in the tournament HUD: how many players must bust before the money,
 * the bubble itself (amber, pulsing, hand-for-hand when the room plays it) and in the money.
 * The right side always shows the minimum cash, as the GG HUD does.
 */
export function BubbleChip({ payouts, playersLeft, handForHand, formatAmount }: {
  payouts: readonly PayoutRow[]; playersLeft: number | null | undefined;
  handForHand?: boolean; formatAmount: (value: number) => string;
}) {
  const status = bubbleStatus(payouts, playersLeft);
  if (!status) return null;
  const { title, sub } = status.kind === 'away' ? COPY.away(status.toMoney) : COPY[status.kind]();
  const minCash = payouts[payouts.length - 1]?.amount ?? 0;

  return (
    <div className={`bubble-chip is-${status.kind}`} role="status" aria-live="polite">
      <span className="bubble-chip-icon" aria-hidden="true">
        {status.kind === 'itm'
          ? <svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
          : <i className="bubble-chip-dot" />}
      </span>
      <span className="bubble-chip-text">
        <span className="bubble-chip-title">
          <b>{title}</b>
          {status.kind === 'bubble' && handForHand ? <em className="bubble-chip-h4h">Hand-for-hand</em> : null}
        </span>
        <small>{sub}</small>
      </span>
      <span className="bubble-chip-prize">
        <small>{status.kind === 'itm' ? `${payouts.length} paid` : <>Min<span className="bubble-chip-long"> cash</span></>}</small>
        <b>{formatAmount(minCash)}</b>
      </span>
    </div>
  );
}
