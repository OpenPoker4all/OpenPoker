import { seatChipRank } from '../../lib/chipRank';
import './chip-rank-medal.css';

const LABEL = { 1: 'Chip leader', 2: '2nd in chips', 3: '3rd in chips' } as const;

/** GG's numbered medal on a seat held by one of the field's top three chip stacks. */
export function ChipRankMedal({ playerId, leaders }: { playerId?: number | string | null; leaders?: readonly (number | string)[] | null }) {
  const rank = seatChipRank(playerId, leaders);
  if (!rank) return null;
  return <span className={`chip-rank-medal medal-${rank}`} role="img" aria-label={LABEL[rank]} data-tip={LABEL[rank]}>{rank}</span>;
}
