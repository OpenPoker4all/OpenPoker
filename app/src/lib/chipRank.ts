/** A seat's field-wide chip rank (1-3) from the event's chip leaders, or null for no medal. */
export function seatChipRank(playerId: number | string | null | undefined, leaders: readonly (number | string)[] | null | undefined): 1 | 2 | 3 | null {
  if (playerId == null || !leaders) return null;
  const index = leaders.findIndex((id) => String(id) === String(playerId));
  return index >= 0 && index < 3 ? (index + 1) as 1 | 2 | 3 : null;
}
