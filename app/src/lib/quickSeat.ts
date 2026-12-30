// SPDX-License-Identifier: AGPL-3.0-only
// The phone's "Play now": one tap from the game list to a chair. Free of React so Node can test it.
import type { LobbyTable } from './api';

/** One tap may spend at most this part of the balance; above it the player picks the amount. */
const MAX_BALANCE_SHARE = 0.1;

/** The lowest-stake public Hold'em table with a free chair, at the one with the most people, then the most players. */
export function quickSeatTable(tables: readonly LobbyTable[]): LobbyTable | null {
  const people = (t: LobbyTable) => t.players - (t.bots || 0);
  return tables
    .filter((t) => t.game === 'holdem' && !t.private && !t.owner_id && !t.chip_economy && t.running && t.players > 0 && t.players < t.seats)
    .sort((a, b) => a.bb - b.bb || people(b) - people(a) || b.players - a.players || a.id.localeCompare(b.id))[0] ?? null;
}

/** A full buy-in when it is a small part of the balance, so a first stack is not a short one; null to ask. */
export function quickBuyIn(table: LobbyTable, balance: number): number | null {
  return table.max_buyin <= balance * MAX_BALANCE_SHARE ? table.max_buyin : null;
}
