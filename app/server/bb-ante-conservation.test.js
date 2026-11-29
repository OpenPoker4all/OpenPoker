import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';

const descriptor = (extra = {}) => ({ baseSb: 100, baseBb: 200, level: 2, levelStartedAt: Date.now(), blindEvery: 10, anteMode: 'big-blind', ...extra });

function makeTable(stacks, { tournament = descriptor(), button = -1 } = {}) {
  const table = new PokerTable({
    id: 'bb-ante', name: 'BB ante', game: 'holdem', sb: 100, bb: 200, ante: 25, seats: 6,
    min_buyin: 100, max_buyin: 100_000, rakePercent: 0, tournament,
  });
  table.saveHand = () => {};
  table.botAct = () => {};
  table.nextHandAt = Date.now() + 1e9;
  stacks.forEach((stack, seat) => { if (stack != null) table.sit({ id: seat + 1, nick: 'P' + seat }, seat, stack); });
  table.button = button;
  table.nextHandAt = 0;
  return table;
}

const chipsOnTable = (table) => table.seats.reduce((sum, s) => sum + (s.player ? s.player.stack + s.player.bet : 0), 0) + table.pot;
const stacksOnly = (table) => table.seats.reduce((sum, s) => sum + (s.player ? s.player.stack : 0), 0);

function playOut(table, choose) {
  for (let guard = 0; table.actor != null && guard < 200; guard++) {
    const p = table.seatOf(table.actor).player;
    const res = table.act(p.id, choose(table, p));
    assert.ok(res?.ok !== false, `act failed: ${JSON.stringify(res)}`);
  }
}
const callDown = (table, p) => (table.toCall(p) > 0 ? 'call' : 'check');
const foldToBb = (table, p) => (table.bbAnte?.id === p.id ? (table.toCall(p) > 0 ? 'call' : 'check') : 'fold');

function assertConserved(stacks, opts, choose) {
  const total = stacks.reduce((a, b) => a + (b ?? 0), 0);
  const table = makeTable(stacks, opts);
  table.startHand();
  assert.equal(chipsOnTable(table), total, 'chips conserved after posting');
  playOut(table, choose);
  assert.equal(table.actor ?? null, null, 'hand reached settlement');
  assert.equal(stacksOnly(table), total, 'chips conserved after settlement');
  return table;
}

test('a walk to the BB returns the blinds and the BB ante intact', () => {
  assertConserved([10_000, 10_000, 10_000], {}, foldToBb);
});

test('a BB who is all-in from the ante keeps total chips conserved through a showdown', () => {
  for (const shortStack of [250, 300, 399, 400]) assertConserved([10_000, 10_000, shortStack], {}, callDown);
});

test('a short BB that cannot cover the live blind conserves chips through a showdown', () => {
  assertConserved([10_000, 10_000, 150], {}, callDown);
  assertConserved([10_000, 10_000, 217], {}, callDown);
});

test('heads-up BB ante conserves chips on both a fold and a showdown', () => {
  assertConserved([10_000, 10_000], {}, foldToBb);
  assertConserved([10_000, 10_000], {}, callDown);
  assertConserved([10_000, 250], {}, callDown);
  assertConserved([250, 10_000], {}, callDown);
});

test('the BB ante is charged to the BB player, not a dead seat', () => {
  const table = makeTable([10_000, null, 10_000, 10_000]);
  table.startHand();
  assert.ok(table.bbAnte, 'BB ante posted');
  const bbPlayer = table.seatOf(table.bbAnte.id).player;
  assert.equal(bbPlayer.totalBet, table.bb + table.ante);
  playOut(table, callDown);
  assert.equal(stacksOnly(table), 30_000);
});

test('cash tables are untouched by the BB-ante mode: every player antes', () => {
  const table = makeTable([1000, 1000, 1000], { tournament: null });
  table.startHand();
  assert.equal(table.bbAnte, null);
  assert.equal(chipsOnTable(table), 3000);
  for (const s of table.seats.slice(0, 3)) assert.ok(s.player.totalBet >= table.ante);
});
