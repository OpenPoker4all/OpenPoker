import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentRoom } from './tournament-room.js';
import { MAX_FLIGHTS } from './tournament-capacity.js';
import { payoutFor, payoutTable } from './tournament.js';
import { addonBreak } from './tournament-reloads.js';
import { PokerTable } from './table.js';

// A fake PokerTable with just the surface the room uses. Bots are only added
// when a test asks for them, so seat and place assertions stay readable.
class FakeTable {
  constructor(id, seats = 6) {
    this.cfg = { id, seats };
    this.players = [];
    this.handNo = 0;
    this.inHand = false;
    this.autofill = false;
    this.events = [];
  }

  occupiedSeats() {
    return this.players.map((player, index) => ({ index, player }));
  }

  humans() {
    return this.players.filter((p) => !p.isBot);
  }

  seatOf(id) {
    const index = this.players.findIndex((p) => p.id === id);
    return index >= 0 ? { index, player: this.players[index] } : null;
  }

  sit(player, seat, stack) {
    if (this.seatOf(player.id)) return { ok: false, error: 'already seated' };
    if (this.players.length >= this.cfg.seats) return { ok: false, error: 'table full' };
    (this.requestedSeats ||= []).push(seat);
    this.players.push({
      ...player,
      stack: stack ?? 1000,
      inHand: false,
      disconnected: false,
      disconnectedAt: 0,
      sittingOut: false,
    });
    return { ok: true, seat: this.players.length - 1 };
  }

  stand(id) {
    const index = this.players.findIndex((p) => p.id === id);
    if (index < 0) return { ok: false };
    const [player] = this.players.splice(index, 1);
    return { ok: true, stack: player.stack };
  }

  fillBots(count) {
    let added = 0;
    while (this.autofill && added < count && this.players.length < this.cfg.seats) {
      this.players.push({ id: `bot-${this.cfg.id}-${this.players.length}`, nick: 'Bot', isBot: true, stack: 1000, inHand: false });
      added += 1;
    }
    return added;
  }

  handInProgress() {
    return this.inHand;
  }

  maybeStart() {
    this.onStart?.(this);
  }

  emit(evt) {
    this.events.push(evt);
  }
}

function harness({ seats = 6, maxTables = 4, prizePool = 10000, mode = 'STANDARD', finalTableSeats, registrationClosesAt, onFinalTable, onStart, ticketValue } = {}) {
  const tables = new Map();
  const calls = { busts: [], winners: [], moves: [], closed: [], broadcasts: [], created: [] };
  const ops = {
    table: (id) => tables.get(id) || null,
    createTable: ({ tableId, seats: tableSeats }) => {
      const table = new FakeTable(tableId, tableSeats || seats);
      table.onStart = onStart;
      tables.set(tableId, table);
      calls.created.push(tableId);
      return table;
    },
    closeTable: (id) => { tables.delete(id); calls.closed.push(id); },
    broadcast: (id) => calls.broadcasts.push(id),
    onFinalTable,
    evictBot: (table) => {
      const bot = table.players.find((p) => p.isBot && !p.inHand);
      if (!bot) return false;
      table.stand(bot.id);
      return true;
    },
    notifyPlayer: (userId, message) => calls.moves.push({ userId, ...message }),
    persistBust: (record) => calls.busts.push(record),
    persistWinner: (record) => calls.winners.push(record),
  };
  const room = new TournamentRoom({
    id: 't1',
    seats,
    maxTables,
    tournament: { prizePool, mode, finalTableSeats, registrationClosesAt, ticket: 'Main Event', ticketValue },
    ops,
  });
  return { room, tables, calls };
}

const player = (n) => ({ id: `p${n}`, nick: `P${n}`, avatar: '' });

test('restore reactivates only persisted scheduler bots, preserving human away state and stacks', () => {
  const { room, tables } = harness({ seats: 3 });
  const snapshot = { version: 1, level: 1, finished: [], flights: [{ id: 'tourney-t1', index: 1, button: 1,
    handStartStack: { scheduled: 900, human: 800, generic: 700 },
    players: [
      { id: 'scheduled', nick: 'Scheduled', seat: 0, stack: 900, isBot: true, scheduleBot: true, away: true, sittingOut: true },
      { id: 'human', nick: 'Human', seat: 1, stack: 800, isBot: false, scheduleBot: false, away: true, sittingOut: true },
      { id: 'generic', nick: 'Generic', seat: 2, stack: 700, isBot: true, scheduleBot: false, away: true, sittingOut: true },
    ] }] };
  assert.equal(room.restore(snapshot), true);
  const table = tables.get('tourney-t1');
  assert.deepEqual(table.seatOf('scheduled').player, { id: 'scheduled', nick: 'Scheduled', avatar: '', isBot: true, scheduleBot: true, stack: 900, inHand: false, disconnected: false, disconnectedAt: 0, sittingOut: false, away: false });
  assert.equal(table.seatOf('human').player.sittingOut, true);
  assert.equal(table.seatOf('human').player.away, true);
  assert.equal(table.seatOf('generic').player.sittingOut, true);
  assert.deepEqual(table.handStartStack, snapshot.flights[0].handStartStack);
});

test('humans fill one flight before another opens, with the legacy id first', () => {
  const { room, calls } = harness();
  const ids = [];
  for (let i = 1; i <= 7; i += 1) {
    const res = room.seat(player(i), { stack: 1000 });
    assert.equal(res.ok, true, `player ${i}`);
    ids.push(res.tableId);
  }
  assert.deepEqual(ids.slice(0, 6), Array(6).fill('tourney-t1'));
  assert.equal(ids[6], 'tourney-t1-1');
  assert.deepEqual(calls.created, ['tourney-t1', 'tourney-t1-1']);
  assert.equal(room.stats().tables, 2);
  assert.equal(room.stats().humansLeft, 7);
});

test('a human takes a bot seat instead of scattering to a new flight', () => {
  const { room, tables } = harness();
  const first = room.seat(player(1), { stack: 1000 });
  const table = tables.get(first.tableId);
  table.autofill = true;
  assert.equal(table.fillBots(5), 5);
  assert.equal(table.occupiedSeats().length, 6);
  const second = room.seat(player(2), { stack: 1000 });
  assert.equal(second.tableId, 'tourney-t1');
  assert.equal(second.index, 1);
  const humans = table.humans().map((p) => p.id).sort();
  assert.deepEqual(humans, ['p1', 'p2']);
});

test('a late registrant preserves all bot competitors and their accumulated chips', () => {
  const {room,tables}=harness({seats:6,maxTables:3});
  for(let index=1;index<=2;index++){
    const table=room.ensureFlight(index);table.autofill=true;table.fillBots(6);
    for(const {player} of table.occupiedSeats())player.stack=10000;
    table.handNo=1;table.inHand=true;
  }
  const first=tables.get('tourney-t1');
  first.players[0].stack=34000;first.players[1].stack=1000;
  first.players[2].stack=1000;first.players[3].stack=4000;
  const bots=room.alivePlayers().map(p=>({id:p.id,stack:p.stack}));
  const result=room.seatRegistrants([player(1)],{stack:10000});
  assert.equal(result.failed.length,0);
  for(const bot of bots)assert.equal(room.tableOf(bot.id)?.seatOf(bot.id)?.player.stack,bot.stack,'no bot stack may be removed to admit a registrant');
  assert.equal(room.alivePlayers().length,13);
  assert.equal(room.alivePlayers().reduce((sum,p)=>sum+p.stack,0),130000);
  assert.equal(room.flights.length,3);
});

test('a full tournament refuses admission without evicting any bot chips',()=>{
  const {room}=harness({seats:2,maxTables:1});
  const table=room.ensureFlight(1);table.autofill=true;table.fillBots(2);
  table.players[0].stack=1700;table.players[1].stack=300;table.handNo=1;table.inHand=true;
  const result=room.seatRegistrants([player(1)],{stack:1000});
  assert.equal(result.seated.length,0);assert.equal(result.failed.length,1);
  assert.deepEqual(room.alivePlayers().map(p=>p.stack),[1700,300]);
});

test('recovered registered seating preserves bot chips and opens another flight',()=>{
  const {room}=harness({seats:2,maxTables:2});
  const table=room.ensureFlight(1);table.autofill=true;table.fillBots(2);
  table.players[0].stack=1700;table.players[1].stack=300;
  const result=room.seat(player(1),{stack:1000,fillBots:false,preserveBots:true});
  assert.equal(result.ok,true);assert.equal(result.index,2);
  assert.deepEqual(table.players.map(p=>p.stack),[1700,300]);
  assert.equal(room.alivePlayers().reduce((sum,p)=>sum+p.stack,0),3000);
});

test('re-seating a player returns their table instead of a second seat', () => {
  const { room } = harness();
  room.seat(player(1), { stack: 1000 });
  const again = room.seat(player(1), { stack: 1000 });
  assert.equal(again.ok, true);
  assert.equal(again.reconnect, true);
  assert.equal(again.tableId, 'tourney-t1');
});

test('the flight cap refuses a field that cannot be seated', () => {
  const { room } = harness({ seats: 2, maxTables: 2 });
  for (let i = 1; i <= 4; i += 1) assert.equal(room.seat(player(i)).ok, true);
  const overflow = room.seat(player(5));
  assert.equal(overflow.ok, false);
  assert.match(overflow.error, /full/);
});

test('places count down across the whole field, not per table', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  assert.equal(flight1.occupiedSeats().length, 6);
  assert.equal(flight2.occupiedSeats().length, 2);

  // Busted seats stay at stack 0 until the table clears them.
  flight1.seatOf('p1').player.stack = 0;
  assert.deepEqual(room.onBust('tourney-t1', player(1)), { id: 'p1', nick: 'P1', place: 8, payout: 0, tableId: 'tourney-t1' });
  // The engine clears the seat right after the hook, inside the same tick.
  flight1.stand('p1');

  flight2.seatOf('p7').player.stack = 0;
  assert.deepEqual(room.onBust('tourney-t1-1', player(7)), { id: 'p7', nick: 'P7', place: 7, payout: 0, tableId: 'tourney-t1-1' });
  assert.equal(room.finished.length, 2);
});

test('players busting in the same hand still get distinct places', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const flight = tables.get('tourney-t1');
  flight.seatOf('p1').player.stack = 0;
  flight.seatOf('p2').player.stack = 0;
  const first = room.onBust('tourney-t1', player(1));
  // The first report ranks every bust of the hand; the second finds it done.
  assert.equal(room.onBust('tourney-t1', player(2)), null);
  const second = room.finished.find((r) => r.id === 'p2');
  assert.deepEqual([first.place, second.place], [7, 8]);
  assert.equal(room.finished.length, 2);
});

test('a bust is recorded once with its field-wide place', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 3; i += 1) room.seat(player(i), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  table.seatOf('p3').player.stack = 0;
  assert.equal(room.onBust('tourney-t1', player(3)).place, 3);
  assert.equal(room.onBust('tourney-t1', player(3)), null, 'a bust is only recorded once');
});

test('20 entrants: every paid place is credited exactly once and the ledger equals the pool', () => {
  const prizePool = 123457;
  const { room, tables, calls } = harness({ prizePool });
  for (let i = 1; i <= 20; i += 1) room.seat(player(i), { stack: 1000 });
  for (const table of tables.values()) table.handNo = 1;

  // Bust p20 down to p2, one at a time; p1 is the last player standing.
  for (let i = 20; i >= 2; i -= 1) {
    const id = `p${i}`;
    const table = room.tableOf(id);
    table.seatOf(id).player.stack = 0;
    room.onBust(table.cfg.id, player(i));
    table.stand(id);
  }
  room.checkWinner();

  const ledger = [
    ...calls.busts.filter((b) => b.payout > 0).map((b) => ({ place: b.place, amount: b.payout })),
    ...calls.winners.map((w) => ({ place: w.place, amount: w.prize })),
  ].sort((a, b) => a.place - b.place);
  assert.deepEqual(ledger, payoutTable(20, prizePool));
  assert.deepEqual(ledger.map((row) => row.place), [1, 2, 3], 'each paid place exactly once');
  assert.equal(ledger.reduce((total, row) => total + row.amount, 0), prizePool);
  assert.deepEqual(calls.busts.map((b) => b.place), Array.from({ length: 19 }, (_, i) => 20 - i));
  assert.equal(room.winner.id, 'p1');
});

test('a satellite room pays the seat as a ticket and no chips down the field', () => {
  const { room, tables, calls } = harness({ mode: 'SATELLITE' });
  for (let i = 1; i <= 4; i += 1) room.seat(player(i), { stack: 1000 });
  tables.get('tourney-t1').handNo = 1;
  for (let i = 4; i >= 2; i -= 1) {
    const table = room.tableOf(`p${i}`);
    table.seatOf(`p${i}`).player.stack = 0;
    room.onBust(table.cfg.id, player(i));
    table.stand(`p${i}`);
  }
  room.checkWinner();
  assert.ok(calls.busts.every((b) => b.payout === 0));
  assert.equal(calls.winners[0].prize, 0);
});

test('a satellite room awards a seat per target buy-in and pays the remainder to the next place', () => {
  const { room, tables, calls } = harness({ mode: 'SATELLITE', prizePool: 35000, ticketValue: 10000 });
  for (let i = 1; i <= 6; i += 1) room.seat(player(i), { stack: 1000 });
  tables.get('tourney-t1').handNo = 1;
  for (let i = 6; i >= 2; i -= 1) {
    const table = room.tableOf(`p${i}`);
    table.seatOf(`p${i}`).player.stack = 0;
    room.onBust(table.cfg.id, player(i));
    table.stand(`p${i}`);
  }
  room.checkWinner();
  const byPlace = Object.fromEntries(calls.busts.map((b) => [b.place, { payout: b.payout, ticket: b.ticket }]));
  assert.deepEqual(byPlace, {
    6: { payout: 0, ticket: '' }, 5: { payout: 0, ticket: '' }, 4: { payout: 5000, ticket: '' },
    3: { payout: 0, ticket: 'Main Event' }, 2: { payout: 0, ticket: 'Main Event' },
  });
  assert.equal(calls.winners[0].prize, 0);
});

test('balancing moves a player off the bigger table and tells their client', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2', 'p3']) flight1.stand(id);
  assert.equal(flight1.occupiedSeats().length, 3);
  assert.equal(flight2.occupiedSeats().length, 6);

  const moves = room.balance();
  assert.equal(moves.length, 1);
  assert.equal(moves[0].from, 'tourney-t1-1');
  assert.equal(moves[0].to, 'tourney-t1');
  assert.equal(flight1.occupiedSeats().length, 4);
  assert.equal(flight2.occupiedSeats().length, 5);
  const notice = calls.moves.find((m) => m.type === 'table_move');
  assert.ok(notice, 'the moved player is told where to reconnect');
  assert.equal(notice.tableId, 'tourney-t1');
  assert.equal(notice.reason, 'balance');
});

test('a player in a running hand is never pulled off a table', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2', 'p3']) flight1.stand(id);
  // Every candidate on the table that would donate a player is in a hand.
  flight2.inHand = true;
  for (const p of flight2.players) p.inHand = true;
  const moves = room.balance();
  assert.equal(moves.length, 0);
  assert.equal(flight1.occupiedSeats().length, 3);
});

test('a short table breaks into the others and its players are moved', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2', 'p3', 'p4']) flight1.stand(id);
  for (const id of ['p7', 'p8', 'p9', 'p10', 'p11']) flight2.stand(id);
  // flight 1: p5,p6 (2 players) · flight 2: p12 (1 player) → one table must go.
  const broken = room.breakShortTables();
  assert.equal(broken.length, 1);
  const survivor = tables.get(broken[0] === 'tourney-t1' ? 'tourney-t1-1' : 'tourney-t1');
  assert.ok(survivor);
  assert.equal(room.stats().playersLeft, 3);
  assert.ok(calls.closed.includes(broken[0]));
  const notices = calls.moves.filter((m) => m.type === 'table_move' && m.reason === 'break');
  assert.ok(notices.length >= 1);
});

test('a short table is kept alive when the other tables are full', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p7', 'p8', 'p9', 'p10', 'p11']) flight2.stand(id);
  const broken = room.breakShortTables();
  assert.deepEqual(broken, []);
  assert.equal(room.stats().playersLeft, 7);
});

test('the last player standing wins the whole prize pool once play has started', () => {
  const { room, tables, calls } = harness();
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  table.seatOf('p2').player.stack = 0;
  room.onBust('tourney-t1', player(2));
  room.sweep();
  assert.equal(room.winner.id, 'p1');
  // Two entrants pay one place (OpenPlayers rule, paidPlaces): the winner takes it all.
  assert.equal(room.winner.prize, 10000);
  assert.equal(calls.winners.length, 1);
  assert.equal(calls.winners[0].playerId, 'p1');
  assert.equal(calls.winners[0].prize, 10000);
});

test('a satellite winner gets a ticket instead of a cash prize', () => {
  const { room, tables, calls } = harness({ mode: 'SATELLITE' });
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  table.seatOf('p2').player.stack = 0;
  room.onBust('tourney-t1', player(2));
  room.sweep();
  assert.equal(room.winner.prize, 0);
  assert.equal(calls.winners[0].prize, 0);
});

test('no winner is crowned before a single hand is dealt', () => {
  const { room } = harness();
  room.seat(player(1), { stack: 1000 });
  room.sweep();
  assert.equal(room.winner, null);
});

test('a mid-hand all-in keeps the field alive until the hand settles', () => {
  const { room, tables } = harness();
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  table.inHand = true;
  // p2 pushed everything into the pot: 0 behind, still contesting the hand.
  table.seatOf('p2').player.stack = 0;
  assert.equal(room.alivePlayers().length, 2, 'an all-in player is still in the event');
  assert.equal(room.checkWinner(), null);
  table.inHand = false;
  room.onBust('tourney-t1', player(2));
  assert.equal(room.checkWinner().id, 'p1');
});

test('the blind clock catches up across flights that open late', () => {
  const { room } = harness();
  room.tournament.blindEvery = 10;
  room.tournament.level = 1;
  room.tournament.levelStartedAt = Date.now() - 25 * 60000;
  assert.equal(room.syncLevel(), 3);
  assert.equal(room.tournament.level, 3);
  const drift = Date.now() - room.tournament.levelStartedAt;
  assert.ok(drift >= 5 * 60000 && drift < 6 * 60000, 'the clock lands on a whole level boundary');
});

test('a flight closed underneath the room is forgotten and reopened on demand', () => {
  const { room, tables } = harness();
  room.seat(player(1), { stack: 1000 });
  tables.delete('tourney-t1'); // an admin close or an idle sweep
  assert.equal(room.pruneClosedFlights(), 1);
  assert.equal(room.flights.length, 0);
  const again = room.seat(player(2), { stack: 1000 });
  assert.equal(again.ok, true);
  assert.equal(again.tableId, 'tourney-t1');
});

test('the room never opens more flights than its cap', () => {
  const { room } = harness({ seats: 2, maxTables: 2 });
  assert.equal(MAX_FLIGHTS, 24);
  for (let i = 1; i <= 4; i += 1) room.seat(player(i));
  assert.equal(room.flights.length, 2);
  assert.equal(room.ensureFlight(3), null);
});

/* ------------------------- seat all registrants (T1) ------------------------- */

const field = (count) => Array.from({ length: count }, (_, i) => player(i + 1));

test('14 registrants with nobody online are all seated across three flights at the start', () => {
  const { room, tables, calls } = harness();
  const { seated, failed } = room.seatRegistrants(field(14), { stack: 1500 });

  assert.deepEqual(failed, []);
  assert.equal(seated.length, 14);
  assert.deepEqual(calls.created, ['tourney-t1', 'tourney-t1-1', 'tourney-t1-2']);
  // The field is dealt evenly across the flights it needs, never 6 + 6 + 2.
  assert.equal(new Set(seated.map(s => s.id)).size, 14);
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [5, 5, 4]);
  for (const table of tables.values()) {
    for (const { player: p } of table.occupiedSeats()) {
      assert.equal(p.stack, 1500, `${p.id} gets the starting stack`);
      assert.equal(p.away, true, `${p.id} is marked away`);
      assert.equal(p.sittingOut, true, `${p.id} sits out until they open the table`);
      assert.ok(!p.isBot, 'no bots are added to a scheduled field');
    }
  }
  assert.equal(room.stats().humansLeft, 14);
});

test('seating the field twice keeps every existing seat', () => {
  const { room, tables } = harness();
  room.seat(player(3), { stack: 1500 }); // an early opener is already playing
  const { seated } = room.seatRegistrants(field(4), { stack: 1500 });
  const again = room.seatRegistrants(field(4), { stack: 1500 });

  assert.deepEqual(seated.map((s) => s.reconnect), [false, false, true, false]);
  assert.ok(again.seated.every((s) => s.reconnect), 'a second pass seats nobody twice');
  const flight = tables.get('tourney-t1');
  assert.equal(flight.occupiedSeats().length, 4);
  assert.ok(!flight.seatOf('p3').player.away, 'a player already at the table is not marked away');
  assert.equal(room.seat(player(1), { stack: 1500 }).tableId, 'tourney-t1', '/play returns the existing seat');
});

test('closed-registration seven-player field forms one seven-seat final table', () => {
  const { room, tables } = harness({ finalTableSeats: 7, registrationClosesAt: Date.now() - 1 });
  for (let i = 1; i <= 7; i += 1) room.seat(player(i), { stack: 1000 });
  assert.equal(room.sweep().finalTable, true);
  assert.equal(room.finalTable, true);
  assert.equal(room.flights.length, 1);
  const table = tables.get('tourney-t1');
  assert.equal(table.cfg.seats, 7);
  assert.deepEqual(table.occupiedSeats().map(({ player: p }) => p.id).sort(), field(7).map((p) => p.id).sort());
});

test('final-table state and seven seats survive room snapshot recovery', () => {
  const { room, tables } = harness({ finalTableSeats: 7, registrationClosesAt: Date.now() - 1 });
  for (let i = 1; i <= 7; i += 1) room.seat(player(i), { stack: 1000 + i });
  room.sweep();
  const snapshot = room.snapshot();
  const restored = harness({ finalTableSeats: 7, registrationClosesAt: Date.now() - 1 });
  assert.equal(restored.room.restore(snapshot), true);
  assert.equal(restored.room.finalTable, true);
  assert.equal(restored.tables.get('tourney-t1').cfg.seats, 7);
  assert.equal(restored.room.stats().playersLeft, 7);
  assert.equal(restored.tables.get('tourney-t1').seatOf('p7').player.stack, 1007);
});

test('restoring a final table reapplies its rules before dealing', () => {
  const order = [];
  const options = {
    finalTableSeats: 7,
    registrationClosesAt: Date.now() - 1,
    onFinalTable: (table) => {
      order.push(['hook', table.holdStart]);
      table.rulesRestored = true;
    },
    onStart: (table) => order.push(['start', table.holdStart, table.rulesRestored]),
  };
  const source = harness(options);
  for (let i = 1; i <= 7; i += 1) source.room.seat(player(i), { stack: 1000 });
  source.room.sweep();
  order.length = 0;
  const snapshot = source.room.snapshot();
  const restored = harness(options);
  assert.equal(restored.room.restore(snapshot), true);
  assert.deepEqual(order, [['hook', true], ['start', false, true]]);
});

test('final-table pre-deal barrier blocks staggered flights until promotion', () => {
  const { room, tables } = harness({ finalTableSeats: 7, registrationClosesAt: Date.now() - 1 });
  for (let i = 1; i <= 7; i += 1) room.seat(player(i), { stack: 1000 });
  const first = tables.get('tourney-t1');
  const second = tables.get('tourney-t1-1');
  second.inHand = true;
  assert.equal(room.canStartHand(first), false);
  second.inHand = false;
  assert.equal(room.canStartHand(first), false);
  room.sweep();
  assert.equal(room.finalTable, true);
  assert.equal(room.canStartHand(first), true, 'formed final table may deal');
});

test('eight registrants start on two flights of four, not six and two', () => {
  const { room, tables } = harness();
  const { seated } = room.seatRegistrants(field(8), { stack: 1500 });
  assert.equal(seated.length, 8);
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [4, 4]);
});

test('late registrants after the start join the shortest open flight', () => {
  const { room, tables } = harness();
  room.seatRegistrants(field(9), { stack: 1500 });
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [5, 4]);
  const late = room.seatRegistrants([player(10)], { stack: 1500 });
  assert.equal(late.seated[0].index, 2);
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [5, 5]);
});

test('the final table forms as soon as the field fits at one table', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2']) flight1.stand(id);
  for (const id of ['p7', 'p8', 'p9', 'p10']) flight2.stand(id);
  flight1.handNo = 1;
  const away = flight2.seatOf('p11').player;
  Object.assign(away, { away: true, sittingOut: true, timeBankCards: 2, stack: 1730 });
  // 4 + 2 = 6 players: the short flight breaks into the final table.
  const { broken } = room.sweep();
  assert.deepEqual(broken, ['tourney-t1-1']);
  assert.ok(calls.closed.includes('tourney-t1-1'));
  assert.equal(flight2.events.at(-1)?.type, 'table_break');
  assert.ok(room.retiredFlights.has(flight2.cfg.id));
  assert.deepEqual(room.snapshot().retiredFlights, [flight2.cfg.id]);
  assert.equal(room.tableOf('p11'), flight1);
  assert.equal(room.redirectFromRetiredFlight('tourney-t1-99','p11'), null);
  assert.equal(room.redirectFromRetiredFlight(flight2.cfg.id,'spectator'), null);
  assert.deepEqual(room.redirectFromRetiredFlight(flight2.cfg.id,'p11'), {
    type: 'table_move', from: flight2.cfg.id, tableId: flight1.cfg.id, reason: 'redirect', index: 1, stack: 1730,
  });
  assert.equal(room.flights.length, 1);
  assert.equal(flight1.occupiedSeats().length, 6);
  const moved = flight1.seatOf('p11').player;
  assert.equal(moved.stack, 1730, 'the stack travels with the player');
  assert.equal(moved.timeBankCards, 2, 'the Time Bank travels with the player');
  assert.equal(moved.away, true, 'the away state travels with the player');
  assert.equal(moved.sittingOut, true);
  assert.equal(room.stats().playersLeft, 6);
  assert.ok(calls.moves.some((m) => m.userId === 'p11' && m.reason === 'break' && m.tableId === 'tourney-t1'));
});

test('three flights consolidate into two once twelve players are left', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 18; i += 1) room.seat(player(i), { stack: 1000 });
  // 4 + 4 + 4 = 12 players fit two tables of 6.
  for (const [id, gone] of [['tourney-t1', [1, 2]], ['tourney-t1-1', [7, 8]], ['tourney-t1-2', [13, 14]]]) {
    for (const n of gone) tables.get(id).stand(`p${n}`);
  }
  const { broken } = room.sweep();
  assert.deepEqual(broken, ['tourney-t1-2']);
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [6, 6]);
});

test('a consolidation waits for the breaking table to finish its hand and nobody is balanced meanwhile', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2']) flight1.stand(id);
  for (const id of ['p7', 'p8', 'p9', 'p10']) flight2.stand(id);
  flight2.inHand = true;
  for (const p of flight2.players) p.inHand = true;
  const first = room.sweep();
  assert.deepEqual(first, { moves: [], broken: [] });
  assert.deepEqual([...tables.values()].map((t) => t.occupiedSeats().length), [4, 2]);
  // Never at two tables at once: the mid-hand players stay where they are.
  assert.equal(flight2.seatOf('p11').player.inHand, true);

  flight2.inHand = false;
  for (const p of flight2.players) p.inHand = false;
  assert.deepEqual(room.sweep().broken, ['tourney-t1-1']);
  assert.equal(flight1.occupiedSeats().length, 6);
});

/** A room wired to real PokerTables that deal immediately, for blind-out play. */
function liveHarness({ seats = 6, prizePool = 0, showdownDelay = 0, settleRoom = false, mode = 'STANDARD' } = {}) {
  const tables = new Map();
  const hands = [];
  const busts = [];
  const winners = [];
  let room;
  const hooks = {
    onEvent: () => {}, onHandSave:h=>hands.push(h),
    onTournamentBust: (table, p) => room.onBust(table.cfg.id, p),
    onFlightSettled: () => { if (settleRoom) room.onFlightSettled(); },
  };
  room = new TournamentRoom({
    id: 't1',
    seats,
    maxTables: 4,
    tournament: { prizePool, mode, blindEvery: 5 },
    ops: {
      table: (id) => tables.get(id) || null,
      createTable: ({ tableId, index, tournament, seats:capacity }) => {
        const table = new PokerTable({
          id: tableId, name: 'Flight', game: 'holdem', sb: 50, bb: 100, seats:capacity ?? seats,
          min_buyin: 1500, max_buyin: 1500, flightIndex: index, tournament,
        }, hooks);
        table.showdownDelay = showdownDelay;
        tables.set(tableId, table);
        return table;
      },
      closeTable: (id) => tables.delete(id),
      broadcast: () => {},
      evictBot: () => false,
      notifyPlayer: () => {},
      persistBust: (record) => busts.push(record),
      persistWinner: (record) => winners.push(record),
    },
  });
  return { room, tables, busts, winners, hands };
}

test('the first hand includes every starting registrant before any flight deals', () => {
  const { room, tables } = liveHarness();
  const registrants = field(14).map(p => ({ ...p, scheduleBot: true }));
  const { failed } = room.seatRegistrants(registrants, { stack: 1500 });
  assert.deepEqual(failed, []);
  const firstHand = [...tables.values()].flatMap(table => table.occupiedSeats()
    .filter(({ player }) => player.inHand).map(({ player }) => player.id)).sort();
  assert.deepEqual(firstHand, registrants.map(p => p.id).sort());
});

test('an absent player is dealt in, blinds down and is eliminated in the right place', () => {
  const { room, tables, busts } = liveHarness();
  // Twelve start on two full flights; two late registrants open the third.
  room.seatRegistrants(field(12), { stack: 1500 });
  room.seatRegistrants([player(13)], { stack: 1500 });
  room.seatRegistrants([player(14)], { stack: 1500 });
  const short = tables.get('tourney-t1-2');
  assert.deepEqual(short.occupiedSeats().map((s) => s.player.id).sort(), ['p13', 'p14']);
  assert.ok(short.handNo >= 1, 'the absent pair is dealt in at the start');

  // Only the third flight plays; the clock runs a minute per tick so the blinds climb.
  let now = Date.now();
  for (let i = 0; i < 20000 && !busts.length; i += 1) {
    now += 60000;
    short.tick(now);
  }

  assert.equal(busts.length, 1, 'one absent player blinded out');
  const [bust] = busts;
  assert.ok(['p13', 'p14'].includes(bust.playerId));
  assert.equal(bust.place, 14, 'the first player out of a 14-player field finishes 14th');
  assert.ok(short.handNo > 1, 'the absent players played several hands');
  const survivor = short.occupiedSeats().map((s) => s.player).find((p) => p.stack > 0);
  assert.equal(survivor.sittingOut, true, 'the other absent player is still sitting out');
  assert.equal(survivor.stack, 3000, 'every chip stayed on the table');
});

/* ------------------------- soak regressions (T3) ------------------------- */

test('a stale inHand flag does not block a move once no hand is running', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  // p6 played the last hand on flight 1; the flag outlives the hand.
  flight1.seatOf('p6').player.inHand = true;

  flight1.inHand = true; // a hand is running: never pull a player out of it
  assert.equal(room.movePlayer({ playerId: 'p6', from: 'tourney-t1', to: 'tourney-t1-1' }, 'balance'), null);

  flight1.inHand = false; // between hands: the flag is stale
  const moved = room.movePlayer({ playerId: 'p6', from: 'tourney-t1', to: 'tourney-t1-1' }, 'balance');
  assert.equal(moved?.to, 'tourney-t1-1');
  assert.ok(tables.get('tourney-t1-1').seatOf('p6'));
});

test('a busted seat waiting to be cleared is never moved and its table is not half broken', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const short = tables.get('tourney-t1-1');
  short.seatOf('p8').player.stack = 0;
  assert.equal(room.breakFlight('tourney-t1-1'), false);
  assert.deepEqual(short.occupiedSeats().map((s) => s.player.id), ['p7', 'p8'], 'nobody left the table');
});

test('a finished hand clears inHand on a real table once its delay runs out', () => {
  const table = new PokerTable({
    id: 'cash-inhand', name: 'Cash', game: 'holdem', sb: 50, bb: 100, seats: 6,
    min_buyin: 1500, max_buyin: 1500,
  }, { onEvent: () => {} });
  table.sit({ id: 'a', nick: 'A' }, 0, 1500);
  table.sit({ id: 'b', nick: 'B' }, 1, 1500);
  assert.ok(table.handInProgress(), 'two players start a hand');
  assert.equal(table.act(table.actor, 'fold').ok, true);
  assert.equal(table.handInProgress(), false);
  const survivor = table.occupiedSeats().find((s) => s.player.id === 'a').player;
  table.stand('b'); // leave between hands so no new deal follows
  assert.equal(survivor.inHand, true, 'the flag still describes the last hand during its delay');
  table.tick(table.nextHandAt + 1);
  assert.equal(survivor.inHand, false, 'the hand is over and the flag is cleared');
});

test('simultaneous busts on two tables get unique places by starting stack', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  // Both hands are over; each table still shows its busted seat at 0.
  flight1.handStartStack = { p1: 400 };
  flight2.handStartStack = { p7: 900 };
  flight1.seatOf('p1').player.stack = 0;
  flight2.seatOf('p7').player.stack = 0;

  // Flight 2 ticks first, then flight 1; the order must not change the places.
  assert.equal(room.knockoutPlace('p7'), 7);
  assert.equal(room.knockoutPlace('p1'), 8);
  const p7 = room.onBust('tourney-t1-1', player(7));
  flight2.stand('p7');
  assert.equal(room.knockoutPlace('p1'), 8, 'already ranked on the other flight');
  assert.equal(room.onBust('tourney-t1', player(1)), null, 'p1 was ranked in the same pass');
  flight1.stand('p1');

  assert.equal(p7.place, 7, 'the larger starting stack finishes higher');
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place]), [['p1', 8], ['p7', 7]]);
  assert.deepEqual(room.finished.map((r) => r.place).sort(), [7, 8]);
});

test('equal starting stacks bust together rank clockwise from the button', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 6; i += 1) room.seat(player(i), { stack: 1000 });
  const flight = tables.get('tourney-t1');
  flight.button = 2; // seat 3 (p4) is first clockwise from the button
  flight.handStartStack = { p2: 500, p4: 500 };
  flight.seatOf('p2').player.stack = 0;
  flight.seatOf('p4').player.stack = 0;
  room.onBust('tourney-t1', player(2));
  room.onBust('tourney-t1', player(4));
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place]), [['p2', 6], ['p4', 5]]);
});

test('the winner waits for the final hand to resolve so 2nd place is recorded', () => {
  const prizePool = 10000;
  const { room, tables, calls } = harness({ prizePool });
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  // The final hand is in its showdown delay: p2 has 0 chips but is still seated.
  table.nextHandAt = Date.now() + 4000;
  table.seatOf('p2').player.stack = 0;
  assert.equal(room.checkWinner(), null, 'no winner during the showdown delay');
  room.sweep();
  assert.equal(room.winner, null);

  table.nextHandAt = 0; // the delay ran out: the table clears the bust
  assert.equal(room.onBust('tourney-t1', player(2)).place, 2);
  table.stand('p2');
  assert.equal(room.checkWinner().id, 'p1');
  const paid = calls.busts.reduce((sum, b) => sum + b.payout, 0) + calls.winners[0].prize;
  assert.equal(paid, prizePool);
});

test('a heads-up finish on real tables ranks 2nd, pays 1st and the ledger equals the pool', () => {
  const prizePool = 10000;
  const { room, tables, busts, winners } = liveHarness({ prizePool, showdownDelay: 4200, settleRoom: true });
  room.seatRegistrants(field(2), { stack: 1500 });
  const table = tables.get('tourney-t1');
  for (const seat of table.occupiedSeats()) Object.assign(seat.player, { isBot: true, away: false, sittingOut: false });
  let now = Date.now();
  // Tables tick every 260 ms and the room sweeps every 2 s, as in index.js.
  for (let i = 0; i < 200000 && !room.winner; i += 1) {
    now += 260;
    table.tick(now);
    if (i % 8 === 0) room.sweep();
  }
  assert.ok(room.winner, 'the event finished');
  assert.equal(busts.length, 1);
  assert.equal(busts[0].place, 2);
  assert.equal(winners.length, 1);
  assert.deepEqual([winners[0].prize, busts[0].payout], [payoutFor(payoutTable(2, prizePool), 1), payoutFor(payoutTable(2, prizePool), 2)]);
  assert.equal(busts[0].payout + winners[0].prize, prizePool);
  assert.equal(table.seatOf(room.winner.id).player.stack, 3000, 'every chip ends with the winner');
});


test('a room snapshot restores seats, stacks, level and finishes', () => {
  const { room, tables } = harness();
  room.tournament.level = 3;
  room.tournament.levelStartedAt = 1_700_000_000_000;
  room.seat(player(1), { stack: 900 });
  room.seat(player(2), { stack: 800 });
  room.finished.push({ id: 'p9', nick: 'P9', place: 5, payout: 100, tableId: 'tourney-t1' });
  tables.get('tourney-t1').finished = [];

  const snapshot = room.snapshot();
  assert.equal(snapshot.version, 1);
  assert.equal(snapshot.level, 3);
  assert.equal(snapshot.flights[0].players.find((p) => p.id === 'p1').stack, 900);

  const restoredHarness = harness();
  // Restored the moment it was saved: no downtime to take off the blind clock.
  assert.equal(restoredHarness.room.restore(snapshot, snapshot.savedAt), true);
  const table = restoredHarness.tables.get('tourney-t1');
  assert.equal(table.seatOf('p1').player.stack, 900);
  assert.equal(table.seatOf('p2').player.stack, 800);
  assert.equal(restoredHarness.room.tournament.level, 3);
  assert.equal(restoredHarness.room.tournament.levelStartedAt, 1_700_000_000_000);
  assert.deepEqual(restoredHarness.room.finished.map((r) => r.place), [5]);
  assert.deepEqual(table.finished.map((r) => r.id), ['p9']);
});

test('a restart preserves remaining decision time and does not reopen a declined rebuy', () => {
  const { room, tables } = harness();
  for (const id of [1, 2]) room.seat(player(id), { stack: 1000 });
  const table = tables.get('tourney-t1');
  const deadline = Date.now() + 12000;
  for (const id of ['p1', 'p2']) Object.assign(table.seatOf(id).player, {
    stack: 0, rebuyPrompted: id === 'p1', rebuyOfferUntil: deadline, rebuyDeclined: id === 'p2',
  });
  const snapshot = room.snapshot();
  const restored = harness();
  assert.equal(restored.room.restore(snapshot, snapshot.savedAt), true);
  const resumed = restored.tables.get('tourney-t1');
  assert.equal(resumed.nextHandAt, deadline);
  assert.equal(resumed.seatOf('p1').player.rebuyPrompted, true);
  assert.equal(resumed.seatOf('p1').player.rebuyOfferUntil, deadline);
  assert.equal(resumed.seatOf('p2').player.rebuyDeclined, true);
  assert.equal(resumed.seatOf('p2').player.rebuyPrompted, false);
});

test('a malformed or older room snapshot is ignored', () => {
  const { room } = harness();
  assert.equal(room.restore(null), false);
  assert.equal(room.restore({ version: 0 }), false);
  assert.equal(room.restore({ version: 1, flights: [] }), true);
});

test('balancing keeps the moved player\'s Time Bank Cards and refill progress', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 12; i += 1) room.seat(player(i), { stack: 1000 });
  const flight1 = tables.get('tourney-t1');
  const flight2 = tables.get('tourney-t1-1');
  for (const id of ['p1', 'p2', 'p3']) flight1.stand(id);
  for (const s of flight2.occupiedSeats()) { s.player.timeBankCards = 1; s.player.timeBankHands = 7; }
  const [move] = room.balance();
  const moved = flight1.seatOf(move.playerId ?? move.id)?.player
    || flight1.occupiedSeats().map((s) => s.player).find((p) => p.timeBankHands === 7);
  assert.deepEqual([moved.timeBankCards, moved.timeBankHands], [1, 7]);
});

test('a move that fails puts the player back with their sit-out flags (EGM final review)', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const source = tables.get('tourney-t1');
  Object.assign(source.seatOf('p6').player, { sittingOut: true, sitOutNextHand: true, away: true, awayChoice: 'out' });
  tables.get('tourney-t1-1').sit = () => ({ ok: false });
  assert.equal(room.movePlayer({ playerId: 'p6', from: 'tourney-t1', to: 'tourney-t1-1' }, 'balance'), null);
  const back = source.seatOf('p6').player;
  assert.equal(back.stack, 1000);
  assert.deepEqual([back.sittingOut, back.sitOutNextHand, back.away, back.awayChoice], [true, true, true, 'out']);
});

test('failed prize persistence cannot put an unpaid finish into a restart snapshot', () => {
  const { room, tables } = harness();
  room.seat(player(1), { stack: 2000 });
  room.seat(player(2), { stack: 0 });
  tables.get('tourney-t1').handNo = 1;
  room.ops.persistBust = () => { throw new Error('award write failed'); };
  assert.throws(() => room.onBust('tourney-t1', player(2)), /award write failed/);
  assert.equal(room.finished.length, 0);
  const snapshot = room.snapshot();
  assert.equal(snapshot.finished.length, 0);
  const restored = liveHarness({ prizePool: 10000 });
  assert.equal(restored.room.restore(snapshot), true);
  restored.tables.get('tourney-t1').tick(Date.now());
  assert.equal(restored.busts.length, 1, 'the failed award retries after restore');
  assert.equal(restored.room.finished[0].id, 'p2');
  restored.room.ops.persistWinner = () => { throw new Error('winner write failed'); };
  assert.throws(() => restored.room.checkWinner(), /winner write failed/);
  assert.equal(restored.room.winner, null, 'a failed winner payment remains retryable');
  restored.room.ops.persistWinner = (record) => restored.winners.push(record);
  assert.equal(restored.room.checkWinner().id, 'p1');
  assert.equal(restored.winners.length, 1);
});

test('JSON snapshots retain bots across restart without treating human nicknames as bots', () => {
  const { room, tables } = harness();
  room.seat(player(1), {stack:900});
  const table = tables.get('tourney-t1');
  table.sit({id:'bot-tourney-t1-1-123',nick:'Opponent',isBot:true},null,700);
  table.seatOf('p1').player.nick = 'bot-tourney-t1-1-124';
  const wire = JSON.stringify(room.snapshot());
  for (const legacy of [false,true]) {
    const snapshot = JSON.parse(wire);
    if (legacy) for (const p of snapshot.flights[0].players) delete p.isBot;
    const restored = harness();
    assert.ok(restored.room.restore(snapshot));
    const flight = restored.tables.get('tourney-t1');
    assert.equal(flight.seatOf('bot-tourney-t1-1-123').player.isBot,true);
    assert.deepEqual(flight.humans().map(p=>p.id), ['p1']);
    assert.equal(flight.seatOf('bot-tourney-t1-1-123').player.stack,700);
  }
});

test('a promoted second flight keeps its table id and seventh seat after restore', () => {
  const config={finalTableSeats:7,registrationClosesAt:Date.now()-100};
  const {room,tables}=harness(config);
  room.seatRegistrants(field(8),{stack:1000});
  for (const {player:p} of [...tables.get('tourney-t1').occupiedSeats()]) tables.get('tourney-t1').stand(p.id);
  room.sweep();
  const target='tourney-t1-1';
  assert.equal(room.flights[0].id,target);
  tables.get(target).occupiedSeats()[0].player.bounty=875;
  const recovered=harness(config);
  recovered.room.restore(room.snapshot());
  assert.equal(recovered.room.flights[0].id,target);
  assert.equal(recovered.tables.get(target).cfg.seats,7);
  assert.equal(recovered.tables.get(target).occupiedSeats()[0].player.bounty,875);
});

test('a returning registrant can bust twice and retains two distinct finish records', () => {
  const {room,tables}=harness();
  let entry=1;
  room.ops.entryNumber=id=>id==='p1'?entry:1;
  room.seatRegistrants(field(4),{stack:1000});
  const t=tables.get('tourney-t1');
  t.seatOf('p1').player.stack=0;
  assert.equal(room.onBust(t.cfg.id,player(1)).entryNumber,1);
  assert.equal(room.onBust(t.cfg.id,player(1)),null);
  t.stand('p1');
  entry++;
  assert.ok(room.allocate(player(1),1000).ok);
  assert.equal(room.isFinished('p1'),false);
  t.seatOf('p1').player.stack=0;
  assert.equal(room.onBust(t.cfg.id,player(1)).entryNumber,2);
  assert.deepEqual(room.finished.map(r=>r.entryNumber),[1,2]);
});

test('a knockout winner stays at the source until post-showdown bounties settle', () => {
  const {room,tables}=harness({mode:'BOUNTY'});
  room.tournament.progressiveBounty=true;
  room.seatRegistrants(field(8),{stack:1000});
  const source=tables.get('tourney-t1'), dest=tables.get('tourney-t1-1');
  source.nextHandAt=Date.now()+1500;
  const before=room.flightState().map(f=>f.players.map(p=>p.id));
  room.sweep();
  assert.deepEqual(room.flightState().map(f=>f.players.map(p=>p.id)),before);
  const moving=source.occupiedSeats()[0].player;
  moving.bounty=1750;
  source.nextHandAt=0;
  assert.ok(room.movePlayer({playerId:moving.id,from:source.cfg.id,to:dest.cfg.id},'balance'));
  assert.equal(dest.seatOf(moving.id).player.bounty,1750);
});

test('seedBots opens and fills flights for a bot-only demo event', () => {
  const { room, tables } = harness({ seats: 6, maxTables: 4 });
  const ops = room.ops;
  const createTable = ops.createTable;
  ops.createTable = (args) => { const table = createTable(args); table.autofill = true; return table; };
  assert.equal(room.seedBots(12), 12);
  assert.equal(room.flights.length, 2);
  assert.equal(room.alivePlayers().length, 12);
  assert.ok([...tables.values()].every((t) => t.players.every((p) => p.isBot)));
  // A human joining a full bot flight takes a bot's seat instead of opening a third table.
  const res = room.seat(player(1), { stack: 1000 });
  assert.equal(res.ok, true);
  assert.equal(room.flights.length, 2);
  assert.equal(room.stats().humansLeft, 1);
});

test('seedBots does nothing once the event has a winner', () => {
  const { room } = harness();
  room.winner = { id: 'p1' };
  assert.equal(room.seedBots(12), 0);
});

test('a snapshot that voids the running hand returns every player to their stack at the start of the hand', () => {
  const { room, tables } = harness();
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  // Mid-hand: p1 has 600 in the pot, p2 has 400.
  table.inHand = true;
  table.handStartStack = { p1: 1000, p2: 1000 };
  table.seatOf('p1').player.stack = 400;
  table.seatOf('p2').player.stack = 600;

  const live = room.snapshot();
  assert.deepEqual(live.flights[0].players.map((p) => p.stack), [400, 600], 'a normal snapshot keeps the live stacks');
  const voided = room.snapshot({ voidLiveHands: true });
  assert.deepEqual(voided.flights[0].players.map((p) => p.stack), [1000, 1000]);
});

test('the initial Go snapshot preserves all qualifying opening stacks before showdown', () => {
  const { room, tables } = liveHarness({ seats: 2, maxTables: 2, prizePool: 4000 });
  const qualifiers = field(4).map((p, i) => ({ ...p, goStack: 9000 + i * 1000 }));
  const expected = qualifiers.reduce((sum, p) => sum + p.goStack, 0);
  assert.equal(room.seatRegistrants(qualifiers, { stack: 10000 }).failed.length, 0);
  // Both tables may already be in their first hand: this is the crash window
  // at Go entry, before either table has produced a completed hand.
  assert.ok([...tables.values()].some(t => t.handInProgress()));
  const snapshot = room.snapshot({ voidLiveHands: true });
  const persisted = snapshot.flights.flatMap(f => f.players).map(p => p.stack);
  assert.equal(persisted.reduce((sum, stack) => sum + stack, 0), expected);
  assert.equal(snapshot.finished.length, 0);
  assert.ok(snapshot.flights.every(f => f.players.every(p => p.stack >= 9000)));
});

test('nine Go qualifiers fit the final table; ten qualifiers start on two eight-seat tables', () => {
  for(const count of [9,10]){
    const {room,tables}=harness({seats:8,finalTableSeats:9,registrationClosesAt:Date.now()-1});
    room.finalTable=count<=9;
    const {seated,failed}=room.seatRegistrants(field(count),{stack:9000});
    assert.equal(failed.length,0);assert.equal(seated.length,count);
    const rooms=room.flights.map(f=>tables.get(f.id));
    assert.deepEqual(rooms.map(t=>t.cfg.seats),count===9?[9]:[8,8]);
    assert.equal(rooms.reduce((sum,t)=>sum+t.occupiedSeats().length,0),count);
  }
});

test('all 193 Go qualifiers are seated and restored even past the normal 24-table cap',()=>{
  const setup=()=>harness({seats:8,maxTables:24});
  const {room}=setup();
  Object.assign(room.tournament,{flipGoFinal:true,goQualifiers:193});
  const players=Array.from({length:193},(_,i)=>({...player(i),goStack:1000+i}));
  const result=room.seatRegistrants(players,{stack:1000});
  assert.deepEqual(result.failed,[]);
  assert.equal(room.flights.length,25);
  const restored=setup().room;
  restored.restore(room.snapshot());
  for(const p of players)assert.equal(restored.tableOf(p.id)?.seatOf(p.id)?.player.stack,p.goStack);
});

test('Flip Go consolidates onto a fresh final table and restores every stack there', () => {
  const options = { seats: 8, maxTables: 2, finalTableSeats: 9, registrationClosesAt: Date.now()-1 };
  const { room, tables, calls } = harness(options);
  Object.assign(room.tournament, { flipGoFinal: true, goQualifiers: 10 });
  room.seatRegistrants(field(9).map((p,i)=>({...p,goStack:1000+i})));
  const oldIds = room.flights.map(f=>f.id);
  assert.equal(room.formFinalTable(), true);
  const final = room.tableOf('p1');
  assert.ok(!oldIds.includes(final.cfg.id), 'every finalist moves to a new table');
  assert.equal(final.cfg.seats, 9);
  assert.equal(final.occupiedSeats().length, 9);
  assert.deepEqual([...final.requestedSeats].sort((a,b)=>a-b), [0,1,2,3,4,5,6,7,8], 'a fresh draw assigns each final-table seat exactly once');
  assert.deepEqual(calls.closed.sort(), oldIds.sort());
  assert.equal(tables.size, 1);
  assert.equal(calls.moves.filter(m=>m.reason==='final').length, 9);
  const restored = harness(options).room;
  assert.equal(restored.restore(room.snapshot()), true);
  for (let i=1;i<=9;i++) {
    assert.equal(restored.tableOf(`p${i}`).cfg.id, final.cfg.id);
    assert.equal(restored.tableOf(`p${i}`).seatOf(`p${i}`).player.stack, 999+i);
  }
});

test('a player who leaves is ranked field-wide like a bust, below no one still in', () => {
  const { room, tables, calls } = harness();
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  const record = room.onLeave('tourney-t1', player(2));
  assert.equal(record.place, 8, 'the first player out of eight finishes 8th');
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place]), [['p2', 8]]);
  assert.equal(room.isFinished('p2'), true);
  tables.get('tourney-t1').stand('p2');
  assert.equal(room.onLeave('tourney-t1', player(2)), null, 'a leaver is ranked once');
  assert.equal(room.onLeave('tourney-t1-1', player(7)).place, 7, 'the next one out takes the next place');
});

test('a leaver finishes above players who had already busted', () => {
  const { room, tables } = harness();
  for (let i = 1; i <= 4; i += 1) room.seat(player(i), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  // p4 lost every chip in the last hand; the table has not cleared the seat yet.
  table.seatOf('p4').player.stack = 0;
  const record = room.onLeave('tourney-t1', player(1));
  assert.equal(record.place, 3);
  assert.equal(room.finished.find((r) => r.id === 'p4').place, 4, 'the earlier bust keeps the lower place');
});

test('starting the clock puts a cached room at level 1 from the real start', () => {
  const { room } = harness();
  room.tournament.blindEvery = 10;
  room.tournament.level = 1;
  // Cached by an early /play or lobby view 35 minutes before the start.
  room.tournament.levelStartedAt = 1_000_000;
  const start = 1_000_000 + 35 * 60000;
  room.startClock(start);
  assert.equal(room.tournament.level, 1);
  assert.equal(room.tournament.levelStartedAt, start);
  assert.equal(room.syncLevel(start + 60000), 1, 'no level passed since the start');
});

test('a restored room does not count the server downtime on its blind clock', () => {
  const { room } = harness();
  room.tournament.blindEvery = 10;
  room.tournament.level = 3;
  const now = Date.now();
  const savedAt = now - 45 * 60000;
  // Two minutes into level 3 when the server stopped, 45 minutes ago.
  room.seat(player(1), { stack: 900 });
  room.tournament.levelStartedAt = savedAt - 2 * 60000;
  const snapshot = { ...room.snapshot(), savedAt };

  const restored = harness();
  restored.room.tournament.blindEvery = 10;
  assert.equal(restored.room.restore(snapshot, now), true);
  assert.equal(restored.room.tournament.levelStartedAt, now - 2 * 60000);
  assert.equal(restored.room.syncLevel(now), 3, 'the level resumes where it stopped');
});

test('a snapshot without a save time keeps its absolute blind clock', () => {
  const { room } = harness();
  const snapshot = { version: 1, level: 2, levelStartedAt: 1_700_000_000_000, flights: [] };
  assert.equal(room.restore(snapshot, 1_700_000_900_000), true);
  assert.equal(room.tournament.levelStartedAt, 1_700_000_000_000);
});

test('the last player in the field who leaves wins the event instead of busting in 1st', () => {
  const prizePool = 10000;
  const { room, tables, calls } = harness({ prizePool });
  room.seat(player(1), { stack: 1000 });
  room.seat(player(2), { stack: 1000 });
  const table = tables.get('tourney-t1');
  table.handNo = 1;
  // p1 just busted p2; p1 leaves during the showdown delay, before the sweep crowns them.
  table.nextHandAt = Date.now() + 4000;
  table.seatOf('p2').player.stack = 0;
  room.onLeave('tourney-t1', player(1));
  assert.deepEqual(calls.busts.map((b) => [b.playerId, b.place]), [['p2', 2]]);
  assert.equal(room.winner?.id, 'p1', 'the leaver is the winner');
  assert.equal(calls.winners.length, 1);
  assert.equal(calls.winners[0].place, 1);
  const paid = calls.busts.reduce((sum, b) => sum + b.payout, 0) + calls.winners[0].prize;
  assert.equal(paid, prizePool, 'every place is paid once and the payouts equal the pool');
  assert.equal(room.onLeave('tourney-t1', player(1)), null, 'nothing is recorded twice');
});

test('a lone entrant who leaves before any play forfeits without a place or prize', () => {
  const { room, calls } = harness();
  room.seat(player(1), { stack: 1000 });
  assert.equal(room.onLeave('tourney-t1', player(1)), null);
  assert.equal(calls.busts.length, 0);
  assert.equal(calls.winners.length, 0);
  assert.equal(room.winner, null);
});

test('a satellite snapshot keeps its seat value so a restart cannot change the seats mid-event', () => {
  const { room } = harness({ mode: 'SATELLITE', prizePool: 35000, ticketValue: 10000 });
  const snapshot = room.snapshot();
  assert.equal(snapshot.ticketValue, 10000);
  // The target event changed (or vanished) while the satellite ran: the restored room keeps the original seats.
  const restored = harness({ mode: 'SATELLITE', prizePool: 35000, ticketValue: 0 });
  assert.equal(restored.room.restore(snapshot), true);
  assert.equal(restored.room.tournament.ticketValue, 10000);
  assert.equal(restored.room.payouts(6).filter((row) => row.ticket).length, 3);
});

test('Malmuth-Harville assigns each rank conditionally and conserves odd chips', async () => {
  const { icmSplit } = await import('./tournament.js');
  assert.deepEqual(icmSplit([2,1,1], [60,36,0]), [42,27,27]);
  assert.deepEqual(icmSplit([1,1,1], [10]), [4,3,3]);
  assert.deepEqual(icmSplit([3,1], [80,20]), [65,35]);
});

test('a deal excludes bots, rejects stale votes and releases the table on expiry or decline', (t) => {
  const {room} = harness({prizePool:1001});
  room.seatRegistrants(field(3), {stack:1000});
  const opponent = room.tableOf('p3').seatOf('p3').player;
  opponent.isBot = true;
  assert.equal(room.requestDeal('p1').ok, false);
  opponent.isBot = false;
  room.tournament.dealMaxPlayers = 2;
  assert.equal(room.requestDeal('p1').ok, false);
  room.tournament.dealMaxPlayers = 3;
  assert.ok(room.requestDeal('p1').ok);
  const oldId = room.deal.id;
  assert.ok(room.voteDeal('p2', oldId, false).ok);
  assert.equal(room.deal, null);
  assert.equal(room.requestDeal('p3').ok, false, 'decline blocks a different proposer too');
  const restored = harness().room;
  restored.restore(room.snapshot());
  assert.equal(restored.requestDeal('p1').ok,false);
  const later = Date.now() + 60_001;
  t.mock.method(Date,'now',() => later);
  assert.ok(room.requestDeal('p3').ok);
  assert.equal(room.voteDeal('p1', oldId, true).ok, false);
  room.deal.endsAt = Date.now() - 1;
  room.sweep();
  assert.equal(room.deal, null);
  assert.equal(room.tableOf('p1').roomPaused(), false);
  assert.equal(room.requestDeal('p1').ok, false, 'expired votes also cool down');
});

test('two Flip stages bank every flight winner and pay every Go qualifier', () => {
  const {room,tables,busts,winners} = liveHarness({seats:2,prizePool:1200,mode:'FLIP',settleRoom:true});
  room.tournament.flipStages = 2;
  room.seatRegistrants(field(4), {stack:1500});
  const first = tables.values().next().value;
  assert.equal(first.occupiedSeats()[0].player.cards.length,3);
  for (const seat of first.occupiedSeats()) assert.ok(first.burnFlipCard(seat.player.id, 1).ok);
  assert.equal(first.lastResult.runItTwice,true);
  let now = Date.now();
  for(let i=0;i<30000 && !room.winner;i++) {
    now += 1000;
    for(const table of [...tables.values()]) table.tick(now);
    room.sweep();
  }
  assert.ok(room.winner);
  assert.equal(room.tableOf(room.winner.id).seatOf(room.winner.id).player.stack,12000);
  assert.ok(room.goPlaces >= 2);
  assert.equal(busts.filter(b=>b.payout>0).length,room.goPlaces-1);
  assert.equal(busts.reduce((n,b)=>n+b.payout,winners[0].prize),1200);
});

test('real table pauses for ICM consent, restores votes and plays for the reserve', () => {
  const {room,tables} = liveHarness({prizePool:1000});
  const table = room.ensureFlight(1);
  table.holdStart=true;
  for(const p of field(2)) table.sit(p,null,1500);
  assert.ok(room.requestDeal('p1').ok);
  const id = room.deal.id;
  assert.ok(room.voteDeal('p1',id,true).ok);
  const restored = liveHarness({prizePool:1000});
  const awards=[];
  restored.room.ops.creditDeal = p => awards.push(p.amount);
  restored.room.restore(room.snapshot());
  assert.equal(restored.room.anyHandInProgress(),false);
  assert.ok(restored.room.voteDeal('p2',id,true).ok);
  assert.deepEqual(awards,[475,475]);
  assert.equal(restored.room.voteDeal('p2',id,true).ok,false);
  assert.equal(restored.room.payouts()[0].amount,50);
  assert.ok(restored.room.anyHandInProgress());
});

const MIN = 60_000;
const BREAK_ANCHOR = 1_700_000_000_000;

// An event that plays 55 minutes, then breaks for 5, from BREAK_ANCHOR.
function breakHarness() {
  const h = harness();
  Object.assign(h.room.tournament, {
    breakAnchor: BREAK_ANCHOR, break_every_min: 60, break_len_min: 5, blindEvery: 10, level: 1,
  });
  return h;
}

test('restore preserves the remaining add-on time but never reopens a used offer', () => {
  const { room } = breakHarness();
  const savedAt = BREAK_ANCHOR;
  for (const left of [60000, 0]) {
    const until = savedAt + left;
    room.restore({ version: 1, savedAt, addonBreakUntil: until }, savedAt + 120000);
    assert.equal(room.tournament.addonBreakUntil, left ? until + 120000 : until);
  }
});

test('a restore across a break keeps the level time already played', () => {
  const saved = breakHarness();
  saved.room.tournament.level = 6;
  saved.room.tournament.levelStartedAt = BREAK_ANCHOR + 50 * MIN;
  const snapshot = { ...saved.room.snapshot(), savedAt: BREAK_ANCHOR + 54 * MIN };

  const { room } = breakHarness();
  // Restored at minute 57, inside the 55-60 break: 4 minutes were played.
  room.restore(snapshot, BREAK_ANCHOR + 57 * MIN);
  // The break runs to minute 60, then 6 more playing minutes finish the level.
  assert.equal(room.tournament.levelStartedAt, BREAK_ANCHOR + 51 * MIN);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 66 * MIN - 1), 6);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 66 * MIN), 7);
});

test('a restore after a break keeps the level time already played', () => {
  const saved = breakHarness();
  saved.room.tournament.level = 6;
  saved.room.tournament.levelStartedAt = BREAK_ANCHOR + 50 * MIN;
  const snapshot = { ...saved.room.snapshot(), savedAt: BREAK_ANCHOR + 54 * MIN };

  const { room } = breakHarness();
  // Down from minute 54 to 62, across the break: 4 played, 6 to go from 62.
  room.restore(snapshot, BREAK_ANCHOR + 62 * MIN);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 68 * MIN - 1), 6);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 68 * MIN), 7);
});

test('a restore without breaks shifts the level start by the downtime', () => {
  const saved = harness();
  saved.room.tournament.levelStartedAt = BREAK_ANCHOR;
  const snapshot = { ...saved.room.snapshot(), savedAt: BREAK_ANCHOR + 4 * MIN };

  const { room } = harness();
  room.restore(snapshot, BREAK_ANCHOR + 30 * MIN);
  assert.equal(room.tournament.levelStartedAt, BREAK_ANCHOR + 26 * MIN);
});

test('a restore without a save time keeps the saved level start', () => {
  const { room } = breakHarness();
  room.restore({ version: 1, level: 2, levelStartedAt: BREAK_ANCHOR + 50 * MIN, flights: [] }, BREAK_ANCHOR + 57 * MIN);
  assert.equal(room.tournament.levelStartedAt, BREAK_ANCHOR + 50 * MIN);
});

test('a clock started before a break gives a level deadline that skips the break', () => {
  const { room } = breakHarness();
  room.startClock(BREAK_ANCHOR + 50 * MIN);
  // 5 playing minutes before the break, 5 after it ends at minute 60.
  assert.equal(room.syncLevel(BREAK_ANCHOR + 65 * MIN - 1), 1);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 65 * MIN), 2);
  assert.equal(room.tournament.levelStartedAt, BREAK_ANCHOR + 65 * MIN);
});

test('the level does not advance during a break', () => {
  const { room } = breakHarness();
  room.startClock(BREAK_ANCHOR + 45 * MIN);
  for (const minute of [55, 57, 59]) assert.equal(room.syncLevel(BREAK_ANCHOR + minute * MIN), 2, `minute ${minute}`);
  assert.equal(room.tournament.levelStartedAt, BREAK_ANCHOR + 55 * MIN);
  assert.equal(room.syncLevel(BREAK_ANCHOR + 70 * MIN), 3);
});

test('restore keeps a scheduled add-on break on its wall clock', () => {
  const until = BREAK_ANCHOR + 60 * MIN;
  for (const minute of [58, 64]) {
    const { room } = breakHarness();
    room.tournament.addon_chips = 1000;
    room.restore({ version: 1, savedAt: BREAK_ANCHOR + 56 * MIN, addonBreakUntil: until }, BREAK_ANCHOR + minute * MIN);
    assert.equal(room.tournament.addonBreakUntil, until);
    assert.equal(addonBreak(room.tournament, until), false);
  }
});

test('a late Flip entry cannot open a solo qualifying flight', () => {
  const {room} = liveHarness({seats:2,mode:'FLIP'});
  room.seatRegistrants(field(2), {stack:1500});
  assert.ok(room.anyHandDealt());
  assert.equal(room.seatRegistrants([field(3)[2]], {stack:1500}).failed.length,1);
  assert.equal(room.flights.length,1);
});

test('Flip burns remain independent until the last decision', () => {
  const {room} = liveHarness({seats:2,mode:'FLIP'});
  room.seatRegistrants(field(2), {stack:1500});
  const t = room.tableOf('p1');
  const view = viewer => t.snapshotFor(viewer).players.find(p=>p.id==='p1').cards;
  const dealt = view('p2');
  assert.ok(t.burnFlipCard('p1',1).ok);
  assert.deepEqual(view('p2'),dealt);
  assert.deepEqual(view(null),dealt);
  assert.equal(t.burnFlipCard('p1',0).ok,false);
  assert.ok(t.burnFlipCard('p2',0).ok);
  assert.deepEqual(view('p2'),[dealt[0],dealt[2]]);
});

test('Flip elimination settles only humans who missed every qualifying round', () => {
  const {room,tables} = liveHarness({seats:2,mode:'FLIP',settleRoom:true});
  const forfeits = [];
  room.ops.forfeitFlipLoser = id => forfeits.push(id);
  room.seatRegistrants(field(4), {stack:1500});
  let now = Date.now();
  for(let i=0;i<30000 && !room.goPlaces;i++) {
    now += 1000;
    for(const table of [...tables.values()]) table.tick(now);
    room.sweep();
  }
  assert.equal(room.goPlaces,2);
  assert.deepEqual(forfeits.sort(), field(4).map(p=>p.id).filter(id=>!room.flipBank.some(p=>p.id===id)).sort());
});

test('the title reserve cannot reduce a guaranteed min-cash', () => {
  const {room} = harness();
  room.seatRegistrants(field(2), {stack:1});
  room.tableOf('p1').seatOf('p1').player.stack=99;
  room.payouts = () => [{amount:1000},{amount:500}];
  assert.ok(room.requestDeal('p1').ok);
  assert.equal(room.deal.reserve,75);
  const share = id => room.deal.shares.find(p=>p.id===id).amount;
  assert.deepEqual([share('p1'),share('p2')],[921,504]);
});

test('an ICM deal in a reload event preserves prizes deferred before the vote', () => {
  const {room} = harness({prizePool:1000});
  room.seatRegistrants(field(2), {stack:100});
  Object.assign(room.tournament,{entrants:20,rebuy_max:1});
  const schedule = room.payouts();
  const earlierPlaces = schedule.slice(2);
  assert.ok(earlierPlaces.length > 0);
  const awards = [];
  room.ops.creditDeal = ({amount}) => awards.push(amount);
  assert.ok(room.requestDeal('p1').ok);
  const id = room.deal.id;
  assert.ok(room.voteDeal('p1',id,true).ok);
  assert.ok(room.voteDeal('p2',id,true).ok);
  assert.deepEqual(room.payouts().slice(1),earlierPlaces);
  assert.equal([...awards,...room.payouts().map(p=>p.amount)].reduce((a,b)=>a+b,0),1000);
});

test('no ICM deal opens while a busted player can still rebuy', () => {
  const {room, tables} = harness({prizePool:1000});
  room.seatRegistrants(field(3), {stack:100});
  Object.assign(room.tournament,{entrants:20,rebuy_max:1});
  const [table] = tables.values();
  const busted = table.players.find(p => p.id === 'p3');
  busted.stack = 0;
  table.hooks = { ...(table.hooks || {}), mayRebuy: (_, p) => p.id === 'p3' && p.stack <= 0 };
  assert.equal(room.canOfferDeal('p1'), false, 'p3 may still rebuy, so the field is not settled');
  assert.equal(room.requestDeal('p1').ok, false);
  table.hooks.mayRebuy = () => false;
  busted.stack = 100;
  assert.equal(room.canOfferDeal('p1'), true, 'once the rebuy is decided a deal is allowed');
});

test('bubble requires multiple flights and exactly one more survivor than paid places', () => {
  const { room } = harness();
  room.seatRegistrants(field(9));
  room.tournament.entrants = 47; // seven paid
  assert.equal(room.stats().handForHand, false);
  room.tableOf('p9').stand('p9');
  assert.equal(room.stats().handForHand, true);
  room.tableOf('p8').stand('p8');
  assert.equal(room.stats().handForHand, false);
});

test('seat draw varies first registrant flight and seat, with evenly filled flights', () => {
  const draws = new Set(), flights = new Set();
  for (let i = 0; i < 40; i++) {
    const { room } = liveHarness({ seats: 8 });
    const { seated } = room.seatRegistrants(field(16));
    assert.deepEqual(room.flightState().map(f => f.players.length), [8, 8]);
    const first = seated.find(p => p.id === 'p1');
    draws.add(first.seat);
    flights.add(first.index);
  }
  assert.ok(draws.size > 1);
  assert.equal(flights.size, 2);
});

test('live flights wait on the bubble and resume independent dealing in the money', () => {
  const { room, tables } = liveHarness({ prizePool: 10000 });
  room.seatRegistrants(field(8), { stack: 1500 });
  room.tournament.entrants = 47;
  const [fast, slow] = [...tables.values()];
  const finish = t => { while (t.handInProgress()) assert.ok(t.act(t.actor, 'fold').ok); };
  assert.equal(room.stats().handForHand, true);
  finish(fast);
  const hand = fast.handNo;
  fast.tick(fast.nextHandAt + 1);
  assert.equal(fast.handNo, hand);
  finish(slow);
  slow.tick(slow.nextHandAt + 1);
  fast.tick(Date.now() + 60000);
  assert.equal(fast.handNo, hand + 1);
  finish(fast);
  // Model a busted seat at showdown; the other flight has not finished yet.
  const out = fast.occupiedSeats()[0].player;
  out.stack = 0;
  fast.tick(fast.nextHandAt + 1);
  assert.equal(room.finished.length, 0);
  finish(slow);
  fast.tick(Date.now() + 60000);
  assert.equal(room.finished[0].id, out.id);
  assert.equal(room.stats().handForHand, false);
  finish(fast);
  fast.tick(fast.nextHandAt + 1);
  assert.ok(fast.handNo >= hand + 3);
});

test('restart replays only the unfinished bubble flight and preserves cross-flight bust ordering', () => {
  const { room, tables } = liveHarness({ prizePool: 10000 });
  room.tournament.entrants = 47;
  room.seatRegistrants(field(8), { stack: 1500 });
  const [fast, slow] = [...tables.values()];
  while (fast.handInProgress()) fast.act(fast.actor, 'fold');
  const first = fast.occupiedSeats()[0].player;
  first.stack = 0;
  fast.handStartStack[first.id] = 600;
  fast.tick(fast.nextHandAt + 1);
  const restarted = liveHarness({ prizePool: 10000 });
  restarted.room.restore(JSON.parse(JSON.stringify(room.snapshot({ voidLiveHands: true }))));
  const a = restarted.tables.get(fast.cfg.id), b = restarted.tables.get(slow.cfg.id);
  a.tick(Date.now());
  assert.equal(a.handInProgress(), false);
  assert.ok(b.handInProgress());
  assert.deepEqual([b.button, b.sbSeat, b.bbSeat], [slow.button, slow.sbSeat, slow.bbSeat]);
  while (b.handInProgress()) b.act(b.actor, 'fold');
  const second = b.occupiedSeats()[0].player;
  second.stack = 0;
  b.handStartStack[second.id] = 400;
  b.tick(b.nextHandAt + 1);
  assert.deepEqual(restarted.busts.map(p => [p.playerId, p.place]), [[second.id, 8], [first.id, 7]]);
});

test('both flights deal after simultaneous busts open the bubble', () => {
  const { room, tables } = liveHarness({ prizePool: 10000 });
  room.seatRegistrants(field(10), { stack: 1500 });
  room.tournament.entrants = 47;
  for (const t of tables.values()) {
    while (t.handInProgress()) assert.ok(t.act(t.actor, 'fold').ok);
    t.occupiedSeats()[0].player.stack = 0;
  }
  for (const t of tables.values()) t.tick(t.nextHandAt + 1);
  assert.equal(room.finished.length, 2);
  assert.deepEqual([...tables.values()].map(t => t.handNo), [2, 2]);
  assert.equal(room.roundDue.size, 0);
});

test('a forfeit cannot split busts from one bubble round', () => {
  const { room, tables, busts } = liveHarness({ prizePool: 10000 });
  room.seatRegistrants(field(8), { stack: 1500 });
  room.tournament.entrants = 47;
  assert.ok(room.stats().handForHand);
  const [fast, slow] = [...tables.values()];
  const bust = (t, startStack) => {
    while (t.handInProgress()) assert.ok(t.act(t.actor, 'fold').ok);
    const p = t.occupiedSeats()[0].player;
    p.stack = 0;
    t.handStartStack[p.id] = startStack;
    return p.id;
  };
  const larger = bust(fast, 5000);
  fast.tick(fast.nextHandAt + 1);
  const leaver = slow.occupiedSeats().find(s => s.player.id !== slow.actor).player;
  room.onLeave(slow.cfg.id, leaver);
  slow.stand(leaver.id);
  fast.tick(fast.nextHandAt + 1);
  assert.deepEqual(busts.map(b => b.playerId), [leaver.id]);
  const smaller = bust(slow, 1000);
  slow.tick(slow.nextHandAt + 1);
  assert.deepEqual(busts.map(b => [b.playerId, b.place]), [[leaver.id, 8], [smaller, 7], [larger, 6]]);
});

test('restore clears showdown busts saved before the bubble with one survivor on the flight', () => {
  const { room, tables } = liveHarness({ prizePool: 10000, showdownDelay: 4200 });
  room.tournament.entrants = 47;
  room.seatRegistrants(field(10), { stack: 1500 });
  const [flight] = tables.values();
  while (flight.handInProgress()) assert.ok(flight.act(flight.actor, 'fold').ok);
  const busted = flight.occupiedSeats().slice(1).map(s => s.player);
  for (const p of busted) p.stack = 0;
  const snapshot = JSON.parse(JSON.stringify(room.snapshot({ voidLiveHands: true })));
  assert.equal(snapshot.roundDue, null);

  const restarted = liveHarness({ prizePool: 10000 });
  assert.ok(restarted.room.restore(snapshot));
  restarted.tables.get(flight.cfg.id).tick(Date.now());
  assert.deepEqual(restarted.room.pendingBusts(), []);
  assert.deepEqual(restarted.busts.map(b => b.playerId).sort(), busted.map(p => p.id).sort());
  assert.deepEqual(restarted.busts.map(b => b.place), [10, 9, 8, 7]);
});

test('a pending bubble bust who leaves is ranked with later busts from that round', () => {
  const { room, tables, busts } = liveHarness({ prizePool: 10000 });
  room.tournament.entrants = 47;
  room.seatRegistrants(field(8), { stack: 1500 });
  const [fast, slow] = tables.values();
  const bust = (table, startStack) => {
    while (table.handInProgress()) assert.ok(table.act(table.actor, 'fold').ok);
    const p = table.occupiedSeats()[0].player;
    p.stack = 0;
    table.handStartStack[p.id] = startStack;
    return p;
  };
  const larger = bust(fast, 5000);
  fast.tick(fast.nextHandAt + 1);
  const result = room.onLeave(fast.cfg.id, larger);
  assert.deepEqual(busts, []);
  assert.ok(result?.keepSeat);
  const smaller = bust(slow, 1000);
  slow.tick(slow.nextHandAt + 1);
  fast.tick(fast.nextHandAt + 1);
  assert.deepEqual(busts.map(b => [b.playerId, b.place]), [[smaller.id, 8], [larger.id, 7]]);
  assert.equal(busts[0].payout, 0);
  assert.ok(busts[1].payout > 0);
  assert.ok(!fast.seatOf(larger.id));
});

test('a pending bubble bust is ranked at once when their table is closing', () => {
  const { room, tables, busts } = liveHarness({ prizePool: 10000 });
  room.tournament.entrants = 47;
  room.seatRegistrants(field(8), { stack: 1500 });
  const [fast] = tables.values();
  while (fast.handInProgress()) assert.ok(fast.act(fast.actor, 'fold').ok);
  const busted = fast.occupiedSeats()[0].player;
  busted.stack = 0;
  fast.tick(fast.nextHandAt + 1);
  const result = room.onLeave(fast.cfg.id, busted, { holdSeat: false });
  assert.ok(!result?.keepSeat, 'a closing table cannot hold the seat');
  assert.equal(result?.id, busted.id);
  assert.deepEqual(busts.map(b => b.playerId), [busted.id]);
});

test('hand-for-hand waits for an open rebuy window before dealing the next round', () => {
  const tables = new Map();
  const busts = [];
  let room;
  const hooks = {
    onEvent: () => {},
    onTournamentBust: (table, p) => room.onBust(table.cfg.id, p),
    onFlightSettled: () => {},
    mayRebuy: (table, p) => !p.isBot && p.stack <= 0,
  };
  room = new TournamentRoom({
    id: 't1', seats: 6, maxTables: 4,
    tournament: { prizePool: 10000, mode: 'STANDARD', blindEvery: 5, rebuy_max: 1, rebuy_until_level: 99 },
    ops: {
      table: (id) => tables.get(id) || null,
      createTable: ({ tableId, index, tournament }) => {
        const table = new PokerTable({ id: tableId, name: 'Flight', game: 'holdem', sb: 50, bb: 100, seats: 6,
          min_buyin: 1500, max_buyin: 1500, flightIndex: index, tournament }, hooks);
        table.showdownDelay = 0;
        tables.set(tableId, table);
        return table;
      },
      closeTable: (id) => tables.delete(id), broadcast: () => {}, evictBot: () => false, notifyPlayer: () => {},
      persistBust: (record) => busts.push(record), persistWinner: () => {},
    },
  });
  room.tournament.entrants = 47;
  room.seatRegistrants(field(8), { stack: 1500 });
  const [fast, slow] = [...tables.values()];
  assert.equal(room.stats().handForHand, true);
  while (fast.handInProgress()) fast.act(fast.actor, 'fold');
  const out = fast.occupiedSeats()[0].player;
  out.stack = 0;
  while (slow.handInProgress()) slow.act(slow.actor, 'fold');
  let now = Date.now();
  fast.tick(Math.max(now, fast.nextHandAt) + 1);
  assert.ok(fast.rebuyHoldUntil > 0, 'the busted player is offered a rebuy');
  slow.tick(Math.max(now, slow.nextHandAt) + 1);
  assert.equal(slow.handNo, 1, 'the next round waits while a rebuy is undecided');
  for (let i = 0; i < 50; i++) { now += 60000; fast.tick(now); slow.tick(now); }
  assert.ok(!fast.seatOf(out.id), 'the lapsed rebuy is ranked out');
  assert.deepEqual(busts.map(b => b.playerId), [out.id]);
  assert.ok(fast.handNo > 1 && slow.handNo > 1, 'both flights deal again');
});

test('a GG freezeout pays a paid place recorded before the sweep closes late registration in the money', () => {
  // Codex review of #176: places were deferred (paid 0) while late registration looked open,
  // and a freezeout never settles deferred prizes, so third place stayed unpaid for good.
  const prizePool = 10_000;
  const { room, tables, calls } = harness({ prizePool, registrationClosesAt: Date.now() + 3_600_000 });
  Object.assign(room.tournament, { deferPayoutsDuringLateReg: true, lateRegItmClose: true });
  for (let i = 1; i <= 8; i += 1) room.seat(player(i), { stack: 1000 });
  for (const table of tables.values()) table.handNo = 1;
  // No lifecycle sweep runs between these busts.
  for (let i = 8; i >= 2; i -= 1) {
    const id = `p${i}`;
    const table = room.tableOf(id);
    table.seatOf(id).player.stack = 0;
    room.onBust(table.cfg.id, player(i));
    table.stand(id);
  }
  const ladder = payoutTable(8, prizePool);
  const paid = calls.busts.filter((b) => b.place <= ladder.length).map((b) => ({ place: b.place, amount: b.payout }));
  assert.deepEqual(paid, ladder.filter((row) => row.place > 1).sort((a, b) => b.place - a.place), 'each paid finish gets its ladder award');
  assert.ok(calls.busts.filter((b) => b.place > ladder.length).every((b) => b.payout === 0), 'no award outside the money');
  assert.equal(room.isLateRegOpen(), false, 'late registration closed once the field reached the money');
});

test('target satellite gives a lone late entrant an opponent before another table can redeal', () => {
  const {room,tables}=harness({seats:6});
  room.tournament.targetStack=1800;
  const first=room.ensureFlight(1);
  for(let n=1;n<=6;n++)first.sit({...player(n),isBot:true},null,1000);
  first.handNo=1;
  const {tableId}=room.seat(player(7),{stack:1000,fillBots:false,preserveBots:true});
  assert.equal(tables.get(tableId).occupiedSeats().length,1);
  assert.equal(room.canDeal(first.cfg.id),false);
  room.balance();
  assert.ok(tables.get(tableId).occupiedSeats().length>=2);
  assert.equal(room.canDeal(first.cfg.id),true);
  assert.equal(room.canDeal(tableId),true);
});

test('ten qualifiers consolidate to a new nine-seat Go final with all surviving stacks on restart',()=>{
  const {room,tables}=harness({seats:8,maxTables:2});
  room.tournament.goFieldSize=10;
  room.seatRegistrants(Array.from({length:10},(_,i)=>({...player(i+1),goStack:1000+i})));
  assert.equal(tables.size,2);
  assert.ok([...tables.values()].every(t=>t.cfg.seats===8));
  const sources=[...tables.keys()];
  const close=room.ops.closeTable;
  room.ops.closeTable=id=>{assert.equal(tables.get(id).events.at(-1)?.type,'table_break','notify observers before closing their table');close(id);};
  room.tableOf('p10').stand('p10');
  const live=room.tableOf('p2');live.inHand=true;
  room.sweep();assert.equal(tables.size,2,'a running hand must finish before moving seats');
  live.inHand=false;room.sweep();
  const final=room.tableOf('p1');
  assert.equal(tables.size,1);assert.equal(final.cfg.seats,9);
  assert.ok(!sources.includes(final.cfg.id));
  const restored=harness({seats:8,maxTables:2}).room;
  restored.restore(room.snapshot());
  for(let i=1;i<=9;i++){
    const t=restored.tableOf('p'+i);assert.equal(t.cfg.id,final.cfg.id);
    assert.equal(t.cfg.seats,9);assert.equal(t.seatOf('p'+i).player.stack,999+i);
  }
});

test('ten Go bots finish on a fresh nine-seat table and every prize follows its place',()=>{
  const {room,tables,hands,busts,winners}=liveHarness({seats:8});
  const awards=[500,250,150,100];
  Object.assign(room.tournament,{goFieldSize:10,goAwards:awards,flipGoLevels:true});
  room.seatRegistrants(field(10).map(p=>({...p,goStack:3000,scheduleBot:true})));
  const old=new Set(tables.keys());
  for(let turn=0;turn<20000&&!room.winner;turn++){
    for(const table of [...tables.values()]){
      if(table.actor!=null){
        const playing=table.occupiedSeats().filter(s=>s.player.inHand&&!s.player.folded);
        assert.ok(table.act(table.actor,playing.length>2?'fold':'allin').ok);
      }else table.tick(Math.max(Date.now(),table.nextHandAt+1));
    }
    room.sweep();
  }
  assert.ok(room.winner);
  const last=hands.at(-1);
  assert.equal(last.meta.tableSeats,9);assert.ok(!old.has(last.tableId));
  assert.deepEqual(last.result.winners.map(w=>w.id),[room.winner.id]);
  assert.equal(last.players.find(p=>p.id===room.winner.id).stack,30000);
  assert.ok(hands.every(h=>h.players.filter(p=>p.inHand).every(p=>p.isBot)));
  assert.equal(winners.length,1);assert.equal(winners[0].prize,awards[0]);
  assert.equal(busts.length,9);assert.equal(new Set(busts.map(p=>p.playerId)).size,9);
  for(const p of busts)assert.equal(p.payout,awards[p.place-1]??0);
});

test('voiding a live hand keeps its number and dealer on repeated restarts', () => {
  let game = liveHarness();
  game.room.seatRegistrants(field(6), { stack: 1500 });
  const first = game.tables.get('tourney-t1');
  assert.ok(first.handInProgress());
  const button = first.button;
  for (let restart = 0; restart < 2; restart++) {
    const snapshot = JSON.parse(JSON.stringify(game.room.snapshot({ voidLiveHands: true })));
    game = liveHarness();
    assert.ok(game.room.restore(snapshot));
    const replay = game.tables.get('tourney-t1');
    assert.ok(replay.handInProgress());
    assert.equal(replay.handNo, 1);
    assert.equal(replay.button, button);
    assert.equal(game.hands.length, 0);
  }
  const table = game.tables.get('tourney-t1');
  while (table.handInProgress()) assert.ok(table.act(table.actor, 'fold').ok);
  assert.equal(game.hands.length, 1);
  const completed = game.room.snapshot({ voidLiveHands: true });
  assert.equal(completed.flights[0].handNo, 1);
  const next = liveHarness();
  assert.ok(next.room.restore(completed));
  const second = next.tables.get('tourney-t1');
  assert.equal(second.handNo, 2);
  assert.notEqual(second.button, button);
});

for (const flipStages of [1, 2]) test(`scheduled bots keep their identity from Flip to Go (${flipStages} stage)`, () => {
  const {room,tables} = liveHarness({seats:2,mode:'FLIP',settleRoom:true});
  room.tournament.flipStages = flipStages;
  room.seatRegistrants(field(4).map(p => ({...p, scheduleBot:true})), {stack:1500});
  const seated = () => [...tables.values()].flatMap(t => t.occupiedSeats().map(s => s.player));
  const checked = new Set();
  let now = Date.now();
  for(let i=0;i<30000 && !room.goPlaces;i++) {
    now += 1000;
    for(const table of [...tables.values()]) table.tick(now);
    room.sweep();
    if (checked.has(room.flipRound)) continue;
    checked.add(room.flipRound);
    assert.ok(seated().every(p => p.isBot && p.scheduleBot), `round ${room.flipRound}`);
  }
  assert.ok(room.goPlaces >= 2);
  assert.ok(seated().length >= 2);
  assert.ok(seated().every(p => p.isBot && p.scheduleBot), 'Go seats');
  assert.ok(room.alivePlayers().every(p => p.scheduleBot));
});
