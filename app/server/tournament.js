// Multi-table tournament seating: flights, balancing and table breaks.
//
// The live server still seats a tournament at a single table, so this module is
// the engine the seating rewrite will call. It is deliberately pure — every
// function takes plain snapshots and returns new ones — so the invariants
// (chip conservation, no table over capacity, balanced counts) are testable
// without spinning up sockets or a database.

export const MIN_TABLE_SIZE = 3;

import { bountyMode, bountyPart } from './funded-bounties.js';

// Payout tiers for organizer escrow contracts frozen before entry-funded bounties.
export function mysteryBountyAmounts(base) {
  return [0.1, 0.25, 0.5, 1, 2, 5, 10].map(tier => Math.max(1, Math.round(base * tier)));
}

/** How many tables a field of `players` needs at `seatsPerTable` seats. */
export function tableCount(players, seatsPerTable) {
  if (players <= 0) return 0;
  if (seatsPerTable <= 0) throw new Error('seatsPerTable must be positive');
  return Math.ceil(players / seatsPerTable);
}

/**
 * Split players into flights of tables.
 * Returns [{ id, players }] with sizes differing by at most one seat, so no
 * table is short while another is full.
 */
export function seatPlayers(players, seatsPerTable, tablePrefix = 't') {
  if (!Array.isArray(players)) throw new Error('players must be an array');
  const count = tableCount(players.length, seatsPerTable);
  const tables = Array.from({ length: count }, (_, i) => ({ id: `${tablePrefix}${i + 1}`, players: [] }));
  // Deal round-robin so empties never cluster; stacks travel with the player.
  players.forEach((player, index) => {
    tables[index % count].players.push({ ...player });
  });
  return tables;
}

/** Total chips across every table — the invariant every move must preserve. */
export function totalChips(tables) {
  return tables.reduce((sum, table) => sum + table.players.reduce((s, p) => s + Number(p.stack || 0), 0), 0);
}

/**
 * The single next move that would balance the field, or null when it is balanced.
 * Moves are considered only between tables whose sizes differ by 2 or more.
 * `canMove` lets the live server refuse to pull a player out of a running hand.
 */
export function nextBalancingMove(tables, { canMove = () => true } = {}) {
  if (tables.length < 2) return null;
  const sorted = [...tables].sort((a, b) => a.players.length - b.players.length);
  const smallest = sorted[0];
  const largest = sorted[sorted.length - 1];
  if (largest.players.length - smallest.players.length < 2) return null;
  const player = [...largest.players].reverse().find((p) => canMove(p));
  if (!player) return null;
  return { playerId: player.id, from: largest.id, to: smallest.id };
}

/** Apply one balancing move, returning a new set of tables. */
export function applyMove(tables, move) {
  if (!move) return tables;
  return tables.map((table) => {
    if (table.id === move.from) {
      return { ...table, players: table.players.filter((p) => p.id !== move.playerId) };
    }
    if (table.id === move.to) {
      const moving = tables.find((t) => t.id === move.from)?.players.find((p) => p.id === move.playerId);
      if (!moving) return table;
      return { ...table, players: [...table.players, { ...moving }] };
    }
    return table;
  });
}

/** Repeatedly balance until no move is possible. */
export function balanceAll(tables, options = {}) {
  let current = tables;
  const moves = [];
  for (let guard = 0; guard < 10_000; guard += 1) {
    const move = nextBalancingMove(current, options);
    if (!move) break;
    moves.push(move);
    current = applyMove(current, move);
  }
  return { tables: current, moves };
}

/**
 * Tables that should break: short-handed while another table can take them.
 * A table is never broken while it is the only one left.
 */
export function tablesToBreak(tables, minSize = MIN_TABLE_SIZE) {
  if (tables.length < 2) return [];
  return tables.filter((t) => t.players.length > 0 && t.players.length < minSize).map((t) => t.id);
}

/**
 * Break the given tables into the remaining ones, smallest player first so the
 * receiving tables stay as even as possible. Returns the surviving tables, the
 * moves performed and the ids that were removed.
 */
export function breakTables(tables, tableIds, seatsPerTable) {
  let current = tables.map((t) => ({ ...t, players: [...t.players] }));
  const moves = [];
  const broken = [];
  for (const id of tableIds) {
    const source = current.find((t) => t.id === id);
    if (!source || current.length < 2) continue;
    const recipients = current.filter((t) => t.id !== id);
    const moved = new Set();
    for (const player of source.players) {
      const target = recipients
        .filter((t) => t.players.length < seatsPerTable)
        .sort((a, b) => a.players.length - b.players.length)[0];
      if (!target) break; // no room anywhere: keep the table alive instead of dropping players
      moves.push({ playerId: player.id, from: id, to: target.id });
      target.players.push({ ...player });
      moved.add(player);
    }
    // Only close the table once every player actually landed somewhere.
    if (source.players.every((p) => moved.has(p))) {
      current = current.filter((t) => t.id !== id);
      broken.push(id);
    }
  }
  return { tables: current, moves, broken };
}

/**
 * Pick the flight table a joining human should be seated at.
 *
 * `occupancies` is the current human count per table in order, `seats` the
 * capacity of one table, `maxTables` the most flights this event may open.
 * Returns a 1-based table index. A new table is only opened when every
 * existing one is full, so humans cluster instead of scattering one per table.
 */
export function nextTableIndex(occupancies, seats, maxTables) {
  if (seats <= 0) throw new Error('seats must be positive');
  if (maxTables <= 0) throw new Error('maxTables must be positive');
  for (let i = 0; i < occupancies.length && i < maxTables; i += 1) {
    if (occupancies[i] < seats) return i + 1;
  }
  if (occupancies.length >= maxTables) return null;
  return occupancies.length + 1;
}

/**
 * Pick the flight for a joining human when flights may have been broken.
 *
 * Unlike `nextTableIndex`, the input is keyed by flight index so a gap left by
 * a broken table is reused instead of shifting every later table. Indices are
 * scanned in order and the first one that can take the player wins: an open
 * flight with human room, or the lowest unopened index. Returns null when the
 * flight cap is reached.
 */
export function nextFlightIndex(humansByIndex, seats, maxTables) {
  if (seats <= 0) throw new Error('seats must be positive');
  if (maxTables <= 0) throw new Error('maxTables must be positive');
  const counts = humansByIndex instanceof Map
    ? humansByIndex
    : new Map(Object.entries(humansByIndex || {}).map(([key, value]) => [Number(key), Number(value)]));
  for (let i = 1; i <= maxTables; i += 1) {
    const count = counts.get(i);
    if (count == null) return i;
    if (count < seats) return i;
  }
  return null;
}

/**
 * Pick the flight for the next human so a field spreads evenly.
 *
 * `field` is how many humans the flights must hold once this one sits. The
 * lowest free indices are opened until there are as many flights as the field
 * needs (`tableCount`), then the open flight with the fewest humans wins, the
 * lowest index on ties. A whole field seated at the start is dealt out like
 * cards (8 players: 4 + 4, never 6 + 2); a single late joiner lands at the
 * shortest open flight. Returns null when the flight cap is reached.
 */
export function spreadFlightIndex(humansByIndex, field, seats, maxTables) {
  if (seats <= 0) throw new Error('seats must be positive');
  if (maxTables <= 0) throw new Error('maxTables must be positive');
  const open = [...humansByIndex.keys()];
  const needed = Math.min(maxTables, tableCount(field, seats));
  const unopened = [];
  for (let i = 1; i <= maxTables && open.length + unopened.length < needed; i += 1) {
    if (!humansByIndex.has(i)) unopened.push(i);
  }
  const candidates = [
    ...open.map((index) => [index, humansByIndex.get(index)]),
    ...unopened.map((index) => [index, 0]),
  ].filter(([, count]) => count < seats);
  if (!candidates.length) return nextFlightIndex(humansByIndex, seats, maxTables);
  return candidates.sort((a, b) => a[1] - b[1] || a[0] - b[0])[0][0];
}

/**
 * The table to break so the field sits at as few tables as it needs.
 *
 * When the remaining players fit at one table fewer than are open, the
 * shortest table goes (the later one on ties, so flight 1 survives): this is
 * what forms the final table once `seatsPerTable` players are left. Returns
 * the table id, or null when every open table is needed.
 */
export function tableToConsolidate(tables, seatsPerTable) {
  if (tables.length < 2) return null;
  const players = tables.reduce((sum, table) => sum + table.players.length, 0);
  if (tableCount(players, seatsPerTable) >= tables.length) return null;
  return tables.reduce((shortest, table) => (table.players.length <= shortest.players.length ? table : shortest)).id;
}

/** Table ids for a tournament's flights, oldest naming first for compatibility. */
export function tournamentTableIds(tournamentId, maxTables = 12) {
  const ids = [`tourney-${tournamentId}`];
  for (let i = 1; i <= maxTables; i += 1) ids.push(`tourney-${tournamentId}-${i}`);
  return ids;
}

/**
 * The live table id of one flight. Flight 1 keeps the legacy `tourney-<id>` id
 * so existing links, registrations and sockets keep working.
 */
export function flightTableId(tournamentId, index) {
  if (!Number.isInteger(index) || index < 1) throw new Error('index must be a positive integer');
  return tournamentTableIds(tournamentId, index)[index - 1];
}

/* -------------------------------- payouts -------------------------------- */

/**
 * OpenPlayers rule — how many places a field pays, GGPoker style: about 15% of the
 * field, with at least one place. Small fields step up by hand so a 3-player
 * event is not 100% paid: 2-3 entrants pay 1, 4-6 pay 2, 7+ pay 3, and from
 * 27 entrants on 15% of the field (rounded down) is more than 3.
 */
export const PAID_FIELD_PERCENT = 15;
const SMALL_FIELD_PLACES = Object.freeze([
  Object.freeze({ minEntrants: 7, places: 3 }),
  Object.freeze({ minEntrants: 4, places: 2 }),
]);

export function paidPlaces(entrants) {
  const field = Math.floor(Number(entrants) || 0);
  const small = SMALL_FIELD_PLACES.find((step) => field >= step.minEntrants)?.places || 1;
  return Math.max(small, Math.floor((field * PAID_FIELD_PERCENT) / 100));
}

function firstHarmonicShare(pool, places) {
  if (!pool || !places) return 0;
  // Bound the harmonic sum in fixed point. Each division loses less than one unit.
  // This keeps large fields linear without constructing a huge common denominator.
  const scale = 1n << 96n;
  let lower = 0n;
  for (let rank = 1; rank <= places; rank++) lower += scale / BigInt(rank);
  const scaled = BigInt(pool) * scale;
  const share = scaled / lower;
  if (share === scaled / (lower + BigInt(places))) return Number(share);

  // The bounds straddle a whole chip. Sum the fractions exactly in this case.
  let numerator = 0n, denominator = 1n;
  for (let rank = 1n; rank <= places; rank++) {
    numerator = numerator * rank + denominator;
    denominator *= rank;
  }
  return Number(BigInt(pool) * denominator / numerator);
}

/**
 * Split `pool` over `places` on a harmonic curve (place n weighs 1/n), so the
 * prize falls steadily down the table: 3 paid is about 55/27/18, and 1st takes
 * about 18% of a 1000-player pool while every min cash still beats the
 * buy-in. Whole chips that sum exactly to the pool; the rounding remainder
 * goes to 1st, so amounts never increase down the table.
 */
export function harmonicSplit(pool, places) {
  // For integer ranks, floor(x / rank) equals floor(floor(x) / rank).
  // Compute the first share once, without rounding an exact third-place chip down.
  const first = firstHarmonicShare(pool, places);
  const amounts = Array.from({ length: places }, (_, index) => Math.floor(first / (index + 1)));
  const remainder = pool - amounts.reduce((sum, amount) => sum + amount, 0);
  return amounts.map((amount, index) => ({ place: index + 1, amount: index === 0 ? amount + remainder : amount }));
}

/**
 * A satellite's paid places: one seat (ticket) per target buy-in collected,
 * at least one and never more than the field, then the cash left over to the
 * next place. Without a known seat value (`ticketValue`) only 1st gets a seat.
 */
function satelliteTable(entrants, pool, ticket, ticketValue) {
  const name = ticket || 'Satellite ticket';
  const value = Math.floor(Number(ticketValue) || 0);
  if (value <= 0) return [{ place: 1, amount: 0, ticket: name }];
  const field = Math.max(1, Math.floor(Number(entrants) || 0));
  const seats = Math.min(field, Math.max(1, Math.floor(pool / value)));
  const rows = Array.from({ length: seats }, (_, index) => ({ place: index + 1, amount: 0, ticket: name }));
  const cash = pool - seats * value;
  return cash > 0 && seats < field ? [...rows, { place: seats + 1, amount: cash }] : rows;
}

/**
 * Every paid place for a field: [{ place, amount, ticket? }], 1st first.
 *
 * Amounts are whole chips that sum exactly to the prize pool and never
 * increase down the table (see paidPlaces and harmonicSplit). A satellite pays
 * seats instead (see satelliteTable); `ticketValue` is the target event's
 * entry cost.
 */
export function payoutTable(entrants, prizePool, { mode = 'STANDARD', ticket = '', ticketValue = 0 } = {}) {
  const pool = Math.max(0, Math.floor(Number(prizePool) || 0));
  if (mode === 'SATELLITE') return satelliteTable(entrants, pool, ticket, ticketValue);
  return harmonicSplit(pool, paidPlaces(entrants)).filter(row => row.amount > 0);
}

/** The seat ticket a place earns from a payout table ('' when none). */
export function ticketFor(table, place) {
  return table.find((row) => row.place === place)?.ticket || '';
}

/** The chip amount a place earns from a payout table (0 when unpaid). */
export function payoutFor(table, place) {
  return table.find((row) => row.place === place)?.amount || 0;
}

/** The first unpaid place: the bubble ("Bubble: 4th"). */
export function bubblePlace(table) {
  return table.length + 1;
}

/** The prize pool of a tournament row: the guarantee or the collected buy-ins. */
export function prizePoolOf(t) {
  const entry = bountyMode(t) ? t.buyin - bountyPart(t) : (Number(t.buyin) || 0) + (Number(t.fee) || 0);
  return Math.max(Number(t.gtd) || 0, (Number(t.reload_pool) || 0) + (Number(t.entrants) || 0) * entry);
}

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n) {
  const value = Math.floor(Number(n) || 0);
  const teen = value % 100;
  if (teen >= 11 && teen <= 13) return `${value}th`;
  return `${value}${{ 1: 'st', 2: 'nd', 3: 'rd' }[value % 10] || 'th'}`;
}

// Malmuth–Harville: after assigning each rank, remove that stack and condition
// the next rank on the chips still in play. Largest remainders conserve chips.
export function icmSplit(stacks, prizes, pool = prizes.reduce((sum, prize) => sum + prize, 0)) {
  if (!stacks.length || stacks.length > 8 || stacks.some(s => !Number.isSafeInteger(s) || s <= 0)
      || prizes.length > stacks.length || prizes.some(p => !Number.isSafeInteger(p) || p < 0))
    throw new RangeError('Invalid ICM field or prizes');
  const equity = stacks.map(() => 0);
  function rank(indices, depth, probability) {
    if (depth >= prizes.length) return;
    const total = indices.reduce((n,i) => n + stacks[i], 0);
    for (const i of indices) {
      const chance = probability * stacks[i] / total;
      equity[i] += chance * prizes[depth];
      rank(indices.filter(j => j !== i), depth+1, chance);
    }
  }
  rank(stacks.map((_,i) => i), 0, 1);
  const total = prizes.reduce((sum, prize) => sum + prize, 0);
  if (!Number.isSafeInteger(pool) || pool < 0 || pool > total) throw new RangeError('Invalid ICM pool');
  const scaled = equity.map(value => total ? value / total * pool : 0);
  const chips = scaled.map(Math.floor);
  let left = pool - chips.reduce((a,b)=>a+b,0);
  for (const i of chips.map((_,i)=>i).sort((a,b)=>(scaled[b]-chips[b])-(scaled[a]-chips[a]))) {
    if (left-- <= 0) break;
    chips[i]++;
  }
  return chips;
}
