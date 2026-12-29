// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
import { createTablePatches } from './state-patch.js';
import { createStateReader } from '../src/lib/tableStatePatch.ts';
import { startServer } from './test-helpers.js';

const wire = (state) => JSON.parse(JSON.stringify(state));
const base = () => ({ id: 't1', now: 1, pot: 0, seats: 3, raiseLocked: false, board: [], result: null, chessClock: undefined,
  players: [{ seat: 0, id: 7, stack: 100, cards: ['??', '??'] }, { seat: 1, empty: true }, { seat: 2, id: 9, stack: 50, cards: ['??', '??'] }],
  log: [{ nick: 'a', action: 'call' }] });
const mine = () => ({ raiseLocked: true, seats: { 0: { seat: 0, id: 7, stack: 100, isMe: true, cards: ['As', 'Kd'] } } });
const watcher = () => ({ raiseLocked: false, seats: {} });
/** What a full message would carry for this viewer. */
const whole = (shared, { seats, ...own }) => {
  const state = wire({ ...shared, ...own });
  for (const i in seats) state.players[i] = wire(seats[i]);
  return state;
};

test('every update rebuilds exactly the state a full message would carry', () => {
  const table = createTablePatches(), shared = base();
  const viewers = [mine(), watcher()].map((own) => ({ own, sent: new Map(), read: createStateReader() }));
  const me = viewers[0].own;
  const steps = [
    () => {},
    (s) => { s.now = 2; },
    (s) => { s.players[0].stack = 90; me.seats[0].stack = 90; s.pot = 10; s.log.push({ nick: 'b', action: 'raise', amount: 10 }); },
    (s) => { s.board = ['2c', '3c', '4c']; s.botNotes = ['n']; me.icmDeal = { id: 1, amount: 5 }; },
    (s) => { s.log[0].action = 'fold'; me.seats[0].cards[0] = '2h'; }, // changed in place
    (s) => { s.players[1] = { seat: 1, id: 3, stack: 5 }; s.players[2] = { seat: 2, empty: true }; },
    (s) => { delete s.botNotes; s.log = []; s.chessClock = { playerId: 7 }; delete me.icmDeal; },
    (s) => { s.chessClock = undefined; me.seats = {}; }, // stood up
    (s) => { s.log = null; me.seats = { 2: { seat: 2, id: 7, isMe: true } }; }, // sat down elsewhere
    (s) => { s.log = Array.from({ length: 40 }, (_, i) => ({ i })); },
    (s) => { s.log = s.log.slice(1).concat({ i: 40 }); },
  ];
  steps.forEach((step, i) => {
    step(shared);
    const update = table.open(shared);
    for (const { own, sent, read } of viewers) {
      const message = JSON.parse(update.messageFor(sent, 't1', own));
      assert.equal(message.first, i ? undefined : true);
      assert.deepEqual(read(message), whole(shared, own), `step ${i}`);
    }
  });
});

test('an update carries only what changed, and leaves the drawn state alone', () => {
  const table = createTablePatches(), read = createStateReader(), sent = new Map(), shared = base(), own = mine();
  const first = read(JSON.parse(table.open(shared).messageFor(sent, 't1', own)));
  const copy = wire(first);
  shared.now = 2; shared.players[2].stack = 40;
  const message = JSON.parse(table.open(shared).messageFor(sent, 't1', own));
  assert.deepEqual(message, { type: 'state_patch', tableId: 't1', own: { set: {} }, shared: { set: { now: 2 },
    entries: { players: { length: 3, changed: { 2: { seat: 2, id: 9, stack: 40, cards: ['??', '??'] } } } } } });
  const second = read(message);
  assert.deepEqual(first, copy);
  assert.equal(second.players[0], first.players[0]);
});

test('a connection that missed an update, or meets a replaced table, starts over in full', () => {
  const table = createTablePatches(), sent = new Map(), late = new Map(), shared = base();
  const isFirst = (update, to) => JSON.parse(update.messageFor(to, 't1', watcher())).first === true;
  let update = table.open(shared);
  assert.equal(isFirst(update, sent), true);
  update = table.open(shared);
  assert.equal(isFirst(update, sent), false);
  assert.equal(isFirst(update, late), true);
  table.open(shared); // nobody was sent this one
  assert.equal(isFirst(table.open(shared), sent), true);
  const replaced = createTablePatches();
  for (let i = 0; i < 4; i++) replaced.open(shared);
  assert.equal(isFirst(replaced.open(shared), sent), true, 'the same count on a new table is not the same state');
  assert.equal(createStateReader()({ type: 'state_patch', tableId: 't1', shared: { set: {} }, own: { set: {} } }), null);
});

test('what everyone is sent holds no hidden card and nothing of one viewer', () => {
  const table = new PokerTable({ id: 't1', name: 'T', game: 'holdem', sb: 5, bb: 10, ante: 0, seats: 6, min_buyin: 200, max_buyin: 1000 }, {});
  for (let i = 0; i < 3; i++) table.sit({ id: i + 1, nick: `p${i}`, avatar: '', isBot: false }, i, 1000);
  table.startHand();
  const shared = table.sharedSnapshot();
  for (const p of shared.players.filter((s) => !s.empty)) assert.equal(p.isMe, false);
  const dealt = shared.players.filter((p) => p.inHand);
  assert.ok(dealt.length >= 2);
  for (const p of dealt) assert.deepEqual(p.cards, ['??', '??']);
  const { seats } = table.ownSnapshot(2);
  assert.deepEqual(Object.keys(seats), ['1']);
  assert.ok(!seats[1].cards.includes('??'));
});

test('a live table sends changes only to a page that asks, and starts in full after a reconnect', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const token = await srv.login('admin', 'admin123');
  const { data } = await srv.get('/api/lobby', { token: token });
  const tableId = data.tables.find((row) => row.game === 'holdem').id;
  const watch = async (extra) => {
    const socket = srv.socket(token);
    await socket.opened;
    socket.send({ type: 'join_table', tableId, observe: true, ...extra });
    return socket;
  };
  const isState = (m) => m.type === 'state' || m.type === 'state_patch';

  const old = await watch({});
  for (let i = 0; i < 4; i++) assert.equal((await old.next(isState)).type, 'state');
  await old.close();

  for (let round = 0; round < 2; round++) {
    const socket = await watch({ statePatches: true });
    const read = createStateReader();
    const first = await socket.next(isState);
    assert.equal(first.first, true);
    const drawn = read(first);
    const keys = Object.keys(drawn).sort();
    for (let i = 0; i < 4; i++) {
      const message = await socket.next(isState);
      assert.equal(message.type, 'state_patch');
      assert.equal(message.first, undefined);
      const state = read(message);
      assert.equal(state.players.length, drawn.players.length);
      assert.deepEqual(Object.keys(state).filter((k) => k !== 'botNotes').sort(), keys.filter((k) => k !== 'botNotes'));
    }
    await socket.close();
  }
});
