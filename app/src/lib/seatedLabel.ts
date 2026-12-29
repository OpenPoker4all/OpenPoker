// The seated count on a cash table row. `players` counts every occupied seat, bots included
// (server/lobby-occupancy.js), so a table with bots says how many of them are bots: a phone
// cannot explain a bare "x/y seated" with a hover tooltip.

export type SeatedCount = { readonly players: number; readonly bots?: number; readonly seats: number };

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** "5/9 seated · 2 bots" when bots sit at the table, otherwise "4/9 seated". */
export function seatedLabel(table: SeatedCount): string {
  const bots = Math.max(0, Number(table.bots) || 0);
  const seated = `${Math.max(0, Number(table.players) || 0)}/${table.seats} seated`;
  return bots ? `${seated} · ${plural(bots, 'bot', 'bots')}` : seated;
}
