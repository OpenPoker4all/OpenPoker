// SPDX-License-Identifier: AGPL-3.0-only
type Seat = { readonly empty?: boolean; readonly isBot?: boolean };
type Table = {
  readonly street: string; readonly walletKind?: string; readonly private?: boolean; readonly ownerId?: number | null;
  readonly tournament?: unknown; readonly spin?: unknown; readonly players: readonly Seat[];
};

/**
 * Public Play Money cash tables deal no hand while only bots sit there (`requireHuman` on the server).
 * True while such a table is waiting for the first person.
 */
export function waitsForPlayer(table: Table): boolean {
  if (table.street !== 'idle' || table.tournament || table.spin || table.private || table.ownerId || table.walletKind !== 'play_money') return false;
  const seated = table.players.filter((seat) => !seat.empty);
  return seated.length > 0 && seated.every((seat) => seat.isBot);
}
