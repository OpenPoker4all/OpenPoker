const MEDALS = 3;

/** Ids of the field's top three chip stacks, biggest first; on a tie the earlier player keeps the place. */
export function chipLeaders(players) {
  return players
    .map((p, order) => ({ id: p.id, stack: Number(p.stack) || 0, order }))
    .filter((p) => p.stack > 0)
    .sort((a, b) => b.stack - a.stack || a.order - b.order)
    .slice(0, MEDALS)
    .map((p) => p.id);
}
