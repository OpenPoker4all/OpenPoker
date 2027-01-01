import { playMoney } from '../../lib/tournamentMoney';
import { seatBountyLabel, type PkoSeatKnockout } from '../../lib/seatBounty';
import './seat-bounty.css';

/** A knockout this seat just won: `id` restarts the animation, `cashLabel` is the cash half. */
export type SeatKnockoutFx = PkoSeatKnockout & { id: number };

/**
 * The player's current knockout bounty, as a plaque on top of their avatar. After a progressive
 * knockout the plaque glows while it takes the new value and the cash won floats up from it.
 */
export function SeatBounty({ seat, walletKind, knockout }: {
  seat: { empty?: boolean; bounty?: number }; walletKind?: string; knockout?: SeatKnockoutFx;
}) {
  const label = seatBountyLabel(seat, walletKind, playMoney);
  if (!label) return null;
  return <>
    <span key={knockout?.id ?? 'plaque'} className={knockout ? 'seat-bounty seat-bounty--won' : 'seat-bounty'} aria-label={`Bounty ${label}`}>{label}</span>
    {knockout && <span key={`gain-${knockout.id}`} className="seat-bounty-gain" role="status"
      aria-label={`+${knockout.cashLabel} · ${knockout.knockouts.length} KO · ${knockout.knockouts.join(', ')}`}>
      +{knockout.cashLabel}
      {knockout.knockouts.length > 1 && <small>{knockout.knockouts.length} KOs</small>}
    </span>}
  </>;
}
