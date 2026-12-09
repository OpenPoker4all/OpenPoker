import type { FinishBreakdown } from '../../lib/tournamentPrizes';
import './finish-prize-split.css';

/** A PKO finish: regular prize, bounty prize and total, one line each (GG's finish message). */
export function FinishPrizeSplit({ split, unit }: { split: FinishBreakdown; unit?: string }) {
  return (
    <dl className="finish-prize-split" aria-label="Prize breakdown">
      <div><dt>Regular prize</dt><dd>{split.regular}</dd></div>
      <div><dt>Bounty prize</dt><dd>{split.bounty}</dd></div>
      <div className="finish-prize-total"><dt>Total prize</dt><dd>{split.total}{unit ? <small> {unit}</small> : null}</dd></div>
    </dl>
  );
}
