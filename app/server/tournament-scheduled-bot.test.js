import test from 'node:test';
import assert from 'node:assert/strict';
import { TournamentRoom } from './tournament-room.js';

function fakeTable(id, seats = 1) {
  const table = { cfg: { id, seats }, seats: [], handInProgress: () => false,
    occupiedSeats: () => table.seats.filter((s) => s.player),
    humans: () => table.occupiedSeats().filter((s) => !s.player.isBot).map((s) => s.player),
    seatOf: (uid) => table.seats.find((s) => s.player?.id === uid),
    sit(profile, index, stack) {
      const slot = table.seats.find((s) => !s.player);
      if (!slot) return { ok: false, error: 'full' };
      slot.player = { ...profile, stack, inHand: false };
      return { ok: true, seat: slot.index };
    },
    stand(uid) { const slot = table.seatOf(uid); if (slot) slot.player = null; },
    maybeStart() {},
  };
  for (let i = 0; i < seats; i++) table.seats.push({ index: i, player: null });
  return table;
}

function roomWith(table) {
  const ops = {
    table: () => table,
    createTable: () => table,
    evictBot: (target, options) => {
      assert.equal(options?.disposableOnly, true);
      const victim = target.occupiedSeats().find((s) => s.player.isBot && !s.player.scheduleBot);
      if (!victim) return false;
      target.stand(victim.player.id);
      return true;
    },
    broadcast() {}, closeTable() {},
  };
  return new TournamentRoom({ id: 'scheduled-bots', seats: table.cfg.seats, maxTables: 1, tournament: {}, ops });
}

test('registered scheduled bots are not evicted when another registrant is allocated', () => {
  const table = fakeTable('tourney-scheduled-bots', 2);
  table.sit({ id: 'scheduled', nick: 'Scheduled', isBot: true, scheduleBot: true }, null, 1000);
  table.sit({ id: 'disposable', nick: 'Disposable', isBot: true }, null, 1000);
  const room = roomWith(table);
  const placed = room.allocate({ id: 'real-paid-bot', nick: 'Paid', scheduleBot: true }, 1000);
  assert.equal(placed.ok, true, 'a disposable bot makes room for the registered bot');
  assert.ok(table.seatOf('scheduled'));
  assert.ok(table.seatOf('real-paid-bot'));
  assert.equal(table.seatOf('disposable'), undefined);
});

test('scheduled-bot identity survives a room move', () => {
  const source = fakeTable('source', 2); const target = fakeTable('target', 2);
  source.sit({ id: 'scheduled', nick: 'Scheduled', isBot: true, scheduleBot: true }, null, 1000);
  const tables = new Map([[source.cfg.id, source], [target.cfg.id, target]]);
  const room = new TournamentRoom({ id: 'move-scheduled', seats: 2, maxTables: 2, tournament: {}, ops: {
    table: (id) => tables.get(id), createTable: () => null, broadcast() {}, closeTable() {},
    notifyPlayer() {},
  }});
  room.flights = [{ index: 1, id: source.cfg.id }, { index: 2, id: target.cfg.id }];
  const moved = room.movePlayer({ playerId: 'scheduled', from: source.cfg.id, to: target.cfg.id }, 'balance');
  assert.ok(moved);
  assert.equal(target.seatOf('scheduled').player.scheduleBot, true);
});

test('all eighteen registered Mystery Battle bots retain a seat in four flights', () => {
  const tables=new Map();
  const room=new TournamentRoom({id:'full-field',seats:5,maxTables:4,tournament:{},ops:{
    table:id=>tables.get(id),createTable:({tableId,seats})=>{const t=fakeTable(tableId,seats);tables.set(tableId,t);return t;},
    evictBot:()=>assert.fail('no disposable seats'),broadcast(){},closeTable(){}
  }});
  const entrants=Array.from({length:18},(_,i)=>({id:i+1,nick:'Bot '+i,scheduleBot:true}));
  assert.deepEqual(room.seatRegistrants(entrants,{stack:1000}).failed,[]);
  const snapshot=room.snapshot();
  assert.deepEqual(snapshot.flights.map(f=>f.players.length),[5,5,5,3]);
  assert.equal(snapshot.flights.flatMap(f=>f.players).filter(p=>p.scheduleBot).length,18);
});

test('scheduled bots start active while absent human registrants remain away', () => {
  const table = fakeTable('mixed-start', 2);
  const room = roomWith(table);
  assert.deepEqual(room.seatRegistrants([
    { id: 'human', nick: 'Human' },
    { id: 'scheduled', nick: 'Scheduled', isBot: true, scheduleBot: true },
  ], { stack: 1000 }).failed, []);
  const human = table.seatOf('human').player;
  const bot = table.seatOf('scheduled').player;
  assert.equal(human.away, true);
  assert.equal(human.sittingOut, true);
  assert.equal(!!bot.away, false);
  assert.equal(!!bot.sittingOut, false);
});
