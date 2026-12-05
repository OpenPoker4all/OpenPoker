import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { PokerTable } from './table.js';
import { createRushPool } from './rush-pool.js';
import { createWaitlist, join, offer, expire, HOLD_MS } from './waitlist.js';
import { toInt, toStrictInt } from './validate.js';

function rushTable(id) {
  const t = new PokerTable({ id, name: id, game: 'rush', sb: 5, bb: 10, min_buyin: 100, max_buyin: 5000, rakePercent: 0, seats: 4 });
  t.nextHandAt = Date.now() + 1e9;
  return t;
}

function handWithHero(from) {
  from.sit({ id: 'H', nick: 'H', timeBankCards: 2, timeBankHands: 5 }, 0, 1000);
  for (const [i, id] of ['B', 'C', 'D'].entries()) from.sit({ id, nick: id, isBot: true }, i + 1, 1000);
  from.button = 3; from.nextHandAt = 0; from.startHand();
}

test('a Rush transfer re-reads the wallet after the cash-out credits it', () => {
  const from = rushTable('r1');
  const to = rushTable('r2');
  handWithHero(from);
  let wallet = 500; // less than the re-buy-in until the old seat is cashed out
  const sent = [];
  const pool = createRushPool({
    listPoolTableIds: () => ['r1', 'r2'],
    getLiveTable: (id) => (id === 'r1' ? from : to),
    getEntry: (id) => ({ table: id === 'r1' ? from : to, clients: [{ userId: 'H', readyState: 1, send: (m) => sent.push(JSON.parse(m)) }] }),
    findUser: (id) => ({ id, nick: id, balance: wallet }),
    cashOutSeat: (table, userId) => { const stack = table.stand(userId).stack; wallet += stack; return { stack }; },
    seatHuman: (table, user, buyin, _seat, _wait, _ins, autoMove) => {
      if (user.balance < buyin) return { ok: false, error: 'not enough balance' };
      wallet -= buyin;
      return table.sit({ id: user.id, nick: user.nick, rushTransfer: autoMove === true }, null, buyin);
    },
    broadcastState: () => {},
    isRealUser: () => true,
    getSetting: (_k, fallback) => fallback,
    ledger: { hasDrop: () => false, credit: () => true },
  });
  assert.equal(from.quickFold('H').ok, true);
  assert.equal(pool.foldOut(from, 'H'), 'moved');
  assert.equal(to.seatOf('H').player.stack, 1000);
  assert.equal(wallet, 500);
  assert.deepEqual(sent, [{ type: 'rush_move', tableId: 'r2', stack: 1000 }]);
});

test('a lobby Rush join owes the big blind while an automatic transfer does not', () => {
  const t = rushTable('r');
  t.handNo = 1;
  t.sit({ id: 'h', nick: 'h' }, 0, 1000);
  assert.equal(t.seatOf('h').player.missedBlinds, true);
  t.stand('h');
  t.sit({ id: 'a', nick: 'a', rushTransfer: true }, 0, 1000);
  assert.equal(t.seatOf('a').player.missedBlinds, false);
});

test('a cash sit-out countdown stays at 0 once expired and resets cleanly after returning', () => {
  const t = new PokerTable({ id: 'c1', name: 'c1', game: 'holdem', seats: 6, sb: 5, bb: 10, min_buyin: 100, max_buyin: 5000, rakePercent: 0 });
  t.sit({ id: 'p1', nick: 'p1' }, 0, 1000);
  const p = t.seatOf('p1').player;
  p.sittingOut = true;
  const start = 1_000_000;
  t.refreshSitOutClocks(start, 0);
  assert.ok(p.sitOutLeftMs > 0);
  const initialMs = p.sitOutLeftMs;
  t.refreshSitOutClocks(start + initialMs + 1000, 0);
  assert.equal(p.sitOutLeftMs, 0);
  // A subsequent refresh must NOT reset 0ms back to a full kick timer.
  t.refreshSitOutClocks(start + initialMs + 2000, 0);
  assert.equal(p.sitOutLeftMs, 0);
  assert.deepEqual(t.expiredSitOuts(start + initialMs + 2000), ['p1']);
  // Returning clears the timer so a future sit-out starts fresh.
  p.sittingOut = false;
  t.refreshSitOutClocks(start + initialMs + 3000, 0);
  assert.equal(p.sitOutLeftMs, null);
  p.sittingOut = true;
  t.refreshSitOutClocks(start + initialMs + 4000, 0);
  assert.equal(p.sitOutLeftMs, initialMs);
});

test('a table-queue offer re-offers to the group queue after expiry', () => {
  const key = 'nlh:1/2:6';
  let s = join(createWaitlist(), 't1', { tableId: 't1' }).state;
  s = join(s, 'g1', { groupKey: key, tables: [] }).state;
  const r = offer(s, 't1', 0, 0, { groupKey: key });
  assert.equal(r.offer.userId, 't1');
  const expired = expire(r.state, HOLD_MS);
  assert.equal(expired.offers[0].userId, 'g1');
});

test('fractional chip amounts are rejected instead of rounded', () => {
  assert.equal(toInt('12.4'), 12, 'general parsing keeps its documented rounding');
  assert.equal(toStrictInt(2.5), null);
  assert.equal(toStrictInt('2.5'), null);
  assert.equal(toStrictInt('3'), 3);
  assert.equal(toStrictInt('0', { min: 0 }), 0);
});

test('auto-muck defaults on like the server', () => {
  const source = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/pages/TablePage.tsx'), 'utf8');
  assert.match(source, /localStorage\.getItem\('ggpoker\.automuck'\) !== '0'/);
});
