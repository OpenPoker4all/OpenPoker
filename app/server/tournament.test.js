import test from 'node:test';
import assert from 'node:assert/strict';
import {
  tableCount,
  seatPlayers,
  totalChips,
  nextBalancingMove,
  applyMove,
  balanceAll,
  tablesToBreak,
  breakTables,
  nextTableIndex,
  nextFlightIndex,
  spreadFlightIndex,
  tableToConsolidate,
  tournamentTableIds,
  flightTableId,
  paidPlaces,
  payoutTable,
  ticketFor,
  payoutFor,
  bubblePlace,
  prizePoolOf,
  ordinal,
} from './tournament.js';

const field = (n, stack = 1000) => Array.from({ length: n }, (_, i) => ({ id: `p${i + 1}`, stack }));

test('tableCount rounds up and never returns zero for a non-empty field', () => {
  assert.equal(tableCount(0, 6), 0);
  assert.equal(tableCount(1, 6), 1);
  assert.equal(tableCount(6, 6), 1);
  assert.equal(tableCount(7, 6), 2);
  assert.equal(tableCount(37, 6), 7);
});

test('seatPlayers spreads a field so table sizes differ by at most one', () => {
  const tables = seatPlayers(field(37), 6);
  const sizes = tables.map((t) => t.players.length);
  assert.equal(tables.length, 7);
  assert.equal(Math.max(...sizes) - Math.min(...sizes) <= 1, true);
  assert.equal(sizes.reduce((a, b) => a + b, 0), 37);
});

test('seatPlayers never exceeds table capacity', () => {
  for (const n of [1, 5, 6, 7, 12, 13, 100]) {
    for (const t of seatPlayers(field(n), 6)) assert.ok(t.players.length <= 6, `${n} players`);
  }
});

test('balancing picks a move only when tables differ by two or more', () => {
  const even = [
    { id: 'a', players: field(5) },
    { id: 'b', players: field(5) },
  ];
  assert.equal(nextBalancingMove(even), null);

  const uneven = [
    { id: 'a', players: field(6) },
    { id: 'b', players: field(3) },
  ];
  const move = nextBalancingMove(uneven);
  assert.equal(move.from, 'a');
  assert.equal(move.to, 'b');
});

test('a balancing move preserves every chip and leaves the source one lighter', () => {
  const tables = [
    { id: 'a', players: field(6, 1500) },
    { id: 'b', players: field(3, 800) },
  ];
  const before = totalChips(tables);
  const after = applyMove(tables, nextBalancingMove(tables));
  assert.equal(totalChips(after), before);
  assert.equal(after.find((t) => t.id === 'a').players.length, 5);
  assert.equal(after.find((t) => t.id === 'b').players.length, 4);
});

test('balanceAll settles a badly split field into near-equal tables', () => {
  const tables = [
    { id: 'a', players: field(9) },
    { id: 'b', players: field(2) },
    { id: 'c', players: field(1) },
  ];
  const { tables: balanced, moves } = balanceAll(tables);
  const sizes = balanced.map((t) => t.players.length);
  assert.equal(Math.max(...sizes) - Math.min(...sizes) <= 1, true);
  assert.equal(totalChips(balanced), totalChips(tables));
  assert.ok(moves.length > 0);
});

test('tablesToBreak ignores the single remaining table and full tables', () => {
  assert.deepEqual(tablesToBreak([{ id: 'only', players: field(2) }]), []);
  assert.deepEqual(
    tablesToBreak([
      { id: 'a', players: field(5) },
      { id: 'b', players: field(2) },
    ]),
    ['b'],
  );
});

test('breaking a table moves everyone and conserves chips', () => {
  const tables = [
    { id: 'a', players: field(4) },
    { id: 'b', players: field(2) },
  ];
  const before = totalChips(tables);
  const { tables: after, broken, moves } = breakTables(tables, ['b'], 6);
  assert.deepEqual(broken, ['b']);
  assert.equal(moves.length, 2);
  assert.equal(after.length, 1);
  assert.equal(after[0].players.length, 6);
  assert.equal(totalChips(after), before);
});

test('a table is not broken when the surviving tables have no room', () => {
  const tables = [
    { id: 'a', players: field(6) },
    { id: 'b', players: field(1) },
  ];
  const { tables: after, broken } = breakTables(tables, ['b'], 6);
  assert.deepEqual(broken, []);
  assert.equal(after.length, 2);
  assert.equal(totalChips(after), totalChips(tables));
});

test('nextTableIndex fills a table before opening the next one', () => {
  assert.equal(nextTableIndex([], 6, 4), 1);
  assert.equal(nextTableIndex([1], 6, 4), 1);
  assert.equal(nextTableIndex([6], 6, 4), 2);
  assert.equal(nextTableIndex([6, 2], 6, 4), 2);
  assert.equal(nextTableIndex([6, 6], 6, 4), 3);
});

test('nextTableIndex never exceeds the flight cap', () => {
  assert.equal(nextTableIndex([6, 6], 6, 2), null);
  assert.throws(() => nextTableIndex([], 0, 3), /seats/);
  assert.throws(() => nextTableIndex([], 6, 0), /maxTables/);
});

test('tournamentTableIds keeps the legacy id first and covers every flight', () => {
  const ids = tournamentTableIds('abc', 3);
  assert.equal(ids[0], 'tourney-abc');
  assert.deepEqual(ids.slice(1), ['tourney-abc-1', 'tourney-abc-2', 'tourney-abc-3']);
  assert.equal(new Set(ids).size, ids.length);
});

test('flightTableId keeps flight 1 on the legacy id and numbers the rest', () => {
  assert.equal(flightTableId('abc', 1), 'tourney-abc');
  assert.equal(flightTableId('abc', 2), 'tourney-abc-1');
  assert.equal(flightTableId('abc', 3), 'tourney-abc-2');
  assert.throws(() => flightTableId('abc', 0), /positive integer/);
  // Every flight id is one the unregistration check already covers.
  const ids = tournamentTableIds('abc', 12);
  for (let i = 1; i <= 12; i += 1) assert.ok(ids.includes(flightTableId('abc', i)));
});

test('nextFlightIndex fills flights in order, then opens the lowest free index', () => {
  assert.equal(nextFlightIndex(new Map(), 6, 4), 1);
  assert.equal(nextFlightIndex(new Map([[1, 6]]), 6, 4), 2);
  assert.equal(nextFlightIndex(new Map([[1, 6], [2, 3]]), 6, 4), 2);
  // A broken table leaves a gap; the gap is reused before a later flight grows.
  assert.equal(nextFlightIndex(new Map([[1, 6], [3, 2]]), 6, 4), 2);
  // Plain-object input is accepted for JSON-shaped callers.
  assert.equal(nextFlightIndex({ 1: 6, 2: 6 }, 6, 4), 3);
});

test('nextFlightIndex refuses to open more flights than the cap', () => {
  assert.equal(nextFlightIndex(new Map([[1, 6], [2, 6], [3, 6]]), 6, 3), null);
  assert.throws(() => nextFlightIndex(new Map(), 0, 3), /seats/);
  assert.throws(() => nextFlightIndex(new Map(), 6, 0), /maxTables/);
});

test('spreadFlightIndex opens the flights a field needs and fills the shortest', () => {
  // 8 humans need two flights of 6: the second opens for the second player.
  assert.equal(spreadFlightIndex(new Map(), 8, 6, 4), 1);
  assert.equal(spreadFlightIndex(new Map([[1, 1]]), 8, 6, 4), 2);
  assert.equal(spreadFlightIndex(new Map([[1, 1], [2, 1]]), 8, 6, 4), 1);
  // A field that fits one flight stays on it.
  assert.equal(spreadFlightIndex(new Map([[1, 3]]), 5, 6, 4), 1);
  // A late joiner sits at the shortest open flight, lowest index on ties.
  assert.equal(spreadFlightIndex(new Map([[1, 5], [2, 4]]), 10, 6, 4), 2);
  assert.equal(spreadFlightIndex(new Map([[1, 4], [2, 4]]), 9, 6, 4), 1);
  // Every open flight full: the lowest free index opens, a broken gap first.
  assert.equal(spreadFlightIndex(new Map([[1, 6], [3, 6]]), 13, 6, 4), 2);
  assert.equal(spreadFlightIndex(new Map([[1, 6], [2, 6]]), 13, 6, 2), null);
});

test('spreadFlightIndex deals a 14-player start out as 5 + 5 + 4', () => {
  let counts = new Map();
  for (let i = 0; i < 14; i += 1) {
    const index = spreadFlightIndex(counts, 14, 6, 4);
    counts = new Map([...counts, [index, (counts.get(index) || 0) + 1]]);
  }
  assert.deepEqual([...counts.entries()].sort((a, b) => a[0] - b[0]), [[1, 5], [2, 5], [3, 4]]);
});

test('tableToConsolidate breaks the shortest table once the field fits at one fewer', () => {
  const tables = (...sizes) => sizes.map((n, i) => ({ id: `t${i + 1}`, players: field(n) }));
  // 4 + 2 = 6 players fit one table of 6: the final table forms.
  assert.equal(tableToConsolidate(tables(4, 2), 6), 't2');
  assert.equal(tableToConsolidate(tables(3, 3), 6), 't2', 'ties break the later table, flight 1 stays');
  assert.equal(tableToConsolidate(tables(4, 4, 4), 6), 't3');
  assert.equal(tableToConsolidate(tables(5, 3, 4), 6), 't2');
  // 7 players still need two tables; one table is never broken.
  assert.equal(tableToConsolidate(tables(4, 3), 6), null);
  assert.equal(tableToConsolidate(tables(5), 6), null);
  assert.equal(tableToConsolidate([], 6), null);
});

test('balancing never moves a player the caller cannot move', () => {
  const tables = [
    { id: 'a', players: [{ id: 'busy', stack: 1000, inHand: true }, ...field(5).map((p) => ({ ...p, inHand: true }))] },
    { id: 'b', players: field(3) },
  ];
  assert.equal(nextBalancingMove(tables, { canMove: (p) => !p.inHand }), null);
  const relaxed = nextBalancingMove(tables);
  assert.equal(relaxed.from, 'a');
  // Balance-all honours the predicate too.
  const { tables: after } = balanceAll(tables, { canMove: (p) => !p.inHand });
  assert.equal(after.find((t) => t.id === 'a').players.length, 6);
});

/* ------------------------------ payout table ------------------------------ */

const sum = (rows) => rows.reduce((total, row) => total + row.amount, 0);

test('paidPlaces pays about 15% of the field, at least one place', () => {
  const expected = { 0: 1, 1: 1, 2: 1, 3: 1, 4: 2, 6: 2, 7: 3, 9: 3, 10: 3, 20: 3, 26: 3, 27: 4, 100: 15, 1000: 150 };
  for (const [entrants, places] of Object.entries(expected)) {
    assert.equal(paidPlaces(Number(entrants)), places, `${entrants} entrants`);
  }
  for (let entrants = 2; entrants <= 2000; entrants += 1) {
    assert.ok(paidPlaces(entrants) >= paidPlaces(entrants - 1), 'never fewer places for a bigger field');
    assert.ok(paidPlaces(entrants) < entrants, 'never the whole field');
  }
});

test('payoutTable pays the exact prize pool in whole chips for 2..1000 entrants', () => {
  const pools = [0, 1, 7, 100, 10000, 123457, 999999];
  for (let entrants = 2; entrants <= 1000; entrants += 1) {
    for (const pool of pools) {
      const rows = payoutTable(entrants, pool);
      assert.equal(sum(rows), pool, `${entrants} entrants, pool ${pool}`);
      assert.ok(rows.length <= entrants, 'never more places than the field');
      rows.forEach((row, index) => {
        assert.equal(row.place, index + 1);
        assert.ok(Number.isInteger(row.amount) && row.amount >= 0);
        if (index > 0) assert.ok(row.amount <= rows[index - 1].amount, `monotonic at ${entrants}/${pool}`);
      });
    }
  }
});

test('payoutTable pays paidPlaces() rows on a decreasing curve with min cash above the buy-in', () => {
  for (let entrants = 2; entrants <= 1000; entrants += 1) {
    const pool = entrants * 1000;
    const rows = payoutTable(entrants, pool);
    assert.equal(rows.length, paidPlaces(entrants), `${entrants} entrants`);
    assert.ok(rows.at(-1).amount >= 1000, `min cash covers the buy-in at ${entrants}`);
    for (let i = 1; i < rows.length; i += 1) assert.ok(rows[i].amount < rows[i - 1].amount || i > 10, `strictly decreasing near the top at ${entrants}`);
  }
  const big = payoutTable(1000, 1000000);
  assert.ok(big[0].amount > 150000 && big[0].amount < 250000, '1st takes about a fifth of a big pool');
});

test('payoutTable gives the rounding remainder to 1st', () => {
  assert.deepEqual(payoutTable(20, 10000), [
    { place: 1, amount: 5455 }, { place: 2, amount: 2727 }, { place: 3, amount: 1818 },
  ]);
  assert.deepEqual(payoutTable(5, 10000).map((r) => r.amount), [6667, 3333]);
  assert.deepEqual(payoutTable(2, 10000), [{ place: 1, amount: 10000 }], 'heads-up is winner-take-all');
  assert.deepEqual(payoutTable(1, 500), [{ place: 1, amount: 500 }], 'a lone entrant takes the pool');
  assert.deepEqual(payoutTable(5, -40).map((r) => r.amount), [0, 0], 'a negative pool pays nothing');
});

test('satellites without a known seat value still pay one ticket to 1st and no chips', () => {
  for (const entrants of [2, 20, 500]) {
    const rows = payoutTable(entrants, 50000, { mode: 'SATELLITE', ticket: 'Sunday Major $250K' });
    assert.deepEqual(rows, [{ place: 1, amount: 0, ticket: 'Sunday Major $250K' }]);
  }
  assert.equal(payoutTable(9, 100, { mode: 'SATELLITE' })[0].ticket, 'Satellite ticket');
});

test('satellites award one seat per target buy-in and pay the remainder in cash to the next place', () => {
  const opts = { mode: 'SATELLITE', ticket: 'Sunday Major $250K', ticketValue: 24000 };
  const seat = (place) => ({ place, amount: 0, ticket: 'Sunday Major $250K' });
  assert.deepEqual(payoutTable(20, 100000, opts), [seat(1), seat(2), seat(3), seat(4), { place: 5, amount: 4000 }]);
  assert.deepEqual(payoutTable(10, 48000, opts), [seat(1), seat(2)], 'an exact multiple pays no cash');
  assert.deepEqual(payoutTable(3, 10000, opts), [seat(1)], 'a short pool still awards one seat');
  assert.deepEqual(payoutTable(3, 100000, opts), [seat(1), seat(2), seat(3)], 'never more seats than the field');
  assert.equal(ticketFor(payoutTable(20, 100000, opts), 4), 'Sunday Major $250K');
  assert.equal(ticketFor(payoutTable(20, 100000, opts), 5), '');
  assert.equal(payoutFor(payoutTable(20, 100000, opts), 5), 4000);
});

test('payout lookups, bubble, prize pool and ordinals', () => {
  const rows = payoutTable(20, 10000);
  assert.equal(payoutFor(rows, 1), 5455);
  assert.equal(payoutFor(rows, 3), 1818);
  assert.equal(payoutFor(rows, 4), 0);
  assert.equal(bubblePlace(rows), 4);
  assert.equal(prizePoolOf({ gtd: 5000, entrants: 10, buyin: 100, fee: 10 }), 5000);
  assert.equal(prizePoolOf({ gtd: 0, entrants: 100, buyin: 100, fee: 10 }), 11000);
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111].map(ordinal),
    ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '101st', '111th']);
});
