// SPDX-License-Identifier: AGPL-3.0-only
// The casino games through the real server: every round must leave the ledger and the balance in agreement.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openFixtureDb, startServer, writeFixture } from './test-helpers.js';
import { settleBlackjack } from './casino-scores.js';
import { advance, emit } from '../src/casino/fx/particles.ts';

const START = 1_000_000;
const cards = (...values) => values.map((v) => ({ v, s: 's' }));

async function player(srv, login, balance = START) {
  const { token, user } = (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'casino-api-test-password' } })).data;
  writeFixture(srv.dataDir, (db) => db.prepare('UPDATE users SET balance = ? WHERE id = ?').run(balance, user.id));
  return { token, id: user.id };
}
const read = (srv, run) => { const db = openFixtureDb(srv.dataDir); try { return run(db); } finally { db.close(); } };
const balanceOf = (srv, id) => read(srv, (db) => db.prepare('SELECT balance FROM users WHERE id = ?').get(id).balance);
const netOf = (srv, id, kind) => read(srv, (db) => db.prepare('SELECT COALESCE(SUM(amount), 0) n FROM transactions WHERE user_id = ? AND kind = ?').get(id, kind).n);

test('a doubled hand risks and returns twice the stake, and a natural keeps its 3 to 2', () => {
  const hand = (p, d, deck = []) => ({ player: cards(...p), dealer: cards(...d), deck: cards(...deck), bet: 100 });
  assert.deepEqual(settleBlackjack(hand([5, 6, 10], [10, 9]), true), { payout: 400, result: 'win', playerTotal: 21, dealerTotal: 19, extraStake: 100 });
  assert.equal(settleBlackjack(hand([5, 6, 2], [10, 9]), true).payout, 0);
  assert.equal(settleBlackjack(hand([5, 6, 8], [10, 9]), true).payout, 200, 'a push returns both stakes');
  const bust = settleBlackjack(hand([10, 2, 10], [10, 6], [5]), true);
  assert.deepEqual([bust.result, bust.payout, bust.dealerTotal], ['bust', 0, 16], 'the dealer does not draw against a bust hand');
  assert.equal(settleBlackjack(hand([14, 13], [10, 9])).payout, 250);
  assert.equal(settleBlackjack(hand([14, 13], [14, 12])).payout, 100);
});

test('doubling through the API settles once, with the ledger and the balance in agreement', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'double_player');
    const play = (body) => srv.post('/api/games/blackjack', { token, body });
    for (let round = 0; round < 12; round += 1) {
      const before = balanceOf(srv, id);
      const dealt = await play({ action: 'deal', bet: 1000 });
      assert.equal(dealt.status, 200);
      if (dealt.data.blackjack) { await play({ action: 'stand' }); continue; }
      const { data, status } = await play({ action: 'double' });
      assert.equal(status, 200, JSON.stringify(data));
      assert.equal(data.player.length, 3);
      assert.equal(data.balance, before - 2000 + data.payout);
      assert.equal(balanceOf(srv, id), data.balance);
      assert.ok([0, 2000, 4000].includes(data.payout), String(data.payout));
      assert.equal((await play({ action: 'double' })).status, 400, 'a settled hand cannot be doubled again');
    }
    assert.equal(balanceOf(srv, id) - START, netOf(srv, id, 'blackjack'));
  } finally { await srv.stop(); }
});

test('doubling needs a second stake and an untouched two-card hand', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'short_player', 1500);
    const play = (body) => srv.post('/api/games/blackjack', { token, body });
    const dealt = await play({ action: 'deal', bet: 1000 });
    if (dealt.data.blackjack) return; // a blackjack cannot be doubled at all; covered below
    const refused = await play({ action: 'double' });
    assert.equal(refused.status, 400);
    assert.equal(balanceOf(srv, id), 500, 'a refused double takes nothing');
    assert.equal((await play({ action: 'state' })).data.active, true, 'the hand is still open');
    assert.equal((await play({ action: 'stand' })).status, 200);
  } finally { await srv.stop(); }
});

test('a blackjack can only stand, so its 3 to 2 cannot be thrown away', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'natural_player', 100_000_000);
    const play = (body) => srv.post('/api/games/blackjack', { token, body });
    for (let round = 0; round < 600; round += 1) {
      const { data } = await play({ action: 'deal', bet: 1000 });
      if (!data.blackjack) { await play({ action: 'stand' }); continue; }
      assert.equal((await play({ action: 'hit' })).status, 400);
      assert.equal((await play({ action: 'double' })).status, 400);
      const before = balanceOf(srv, id);
      const end = (await play({ action: 'stand' })).data;
      assert.ok(end.payout === 2500 || (end.payout === 1000 && end.dealerTotal === 21), JSON.stringify(end));
      assert.equal(balanceOf(srv, id), before + end.payout);
      return;
    }
    assert.fail('no blackjack in 600 hands');
  } finally { await srv.stop(); }
});

test('a double respects the table limit an operator set', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'limit_player');
    const admin = await srv.login('admin', 'admin123');
    const saved = await srv.post('/api/admin/casino/config', { token: admin, body: { games: { blackjack: { enabled: true, minBet: 100, maxBet: 1500 } } } });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const dealt = await srv.post('/api/games/blackjack', { token, body: { action: 'deal', bet: 1000 } });
    assert.equal(dealt.status, 200);
    assert.notEqual((await srv.post('/api/games/blackjack', { token, body: { action: 'double' } })).status, 200);
    assert.equal(balanceOf(srv, id), START - 1000);
  } finally { await srv.stop(); }
});

test('an operator refund of an open hand is not paid again after a restart', async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  try {
    const { token, id } = await player(srv, 'refund_player');
    const admin = await srv.login('admin', 'admin123');
    await srv.post('/api/games/blackjack', { token, body: { action: 'deal', bet: 1000 } });
    const cleared = await srv.post(`/api/admin/casino/blackjack/${id}/clear`, { token: admin, body: { refund: true, reason: 'Stuck hand in a test' } });
    assert.equal(cleared.status, 200, JSON.stringify(cleared.data));
    assert.equal(balanceOf(srv, id), START);
    await srv.stop();
    srv = await startServer({ dataDir });
    assert.equal(balanceOf(srv, id), START);
  } finally { await srv.stop(); }
});

test('one roulette spin settles a whole layout and charges its total once', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'layout_player');
    const bets = [{ kind: 'red', amount: 500 }, { kind: 'number', value: 17, amount: 100 }, { kind: 'dozen2', amount: 200 }];
    for (let round = 0; round < 10; round += 1) {
      const before = balanceOf(srv, id);
      const { data, status } = await srv.post('/api/games/roulette', { token, body: { bets } });
      assert.equal(status, 200, JSON.stringify(data));
      assert.equal(data.bet, 800);
      assert.equal(data.results.length, 3);
      assert.equal(data.payout, data.results.reduce((sum, r) => sum + r.payout, 0));
      assert.equal(data.balance, before - 800 + data.payout);
    }
    const before = balanceOf(srv, id);
    for (const bad of [[], [{ kind: 'number', value: 37, amount: 100 }], [{ kind: 'red', amount: -100 }], [{ kind: 'red', amount: 1.5 }],
      [{ kind: 'red', amount: 100 }, { kind: 'red', amount: 100 }], [{ kind: '__proto__', amount: 100 }], [null], 'red']) {
      assert.equal((await srv.post('/api/games/roulette', { token, body: { bets: bad } })).status, 400, JSON.stringify(bad));
    }
    assert.equal(balanceOf(srv, id), before);
    assert.equal(before - START, netOf(srv, id, 'roulette'));
  } finally { await srv.stop(); }
});

test('roulette history keeps what each spin cost and paid, for its own player only', async () => {
  const srv = await startServer();
  try {
    const { token, id } = await player(srv, 'history_player');
    const other = await player(srv, 'history_other');
    const history = async (as) => (await srv.get('/api/games/roulette/history', { token: as })).data.spins;
    assert.equal((await srv.get('/api/games/roulette/history')).status, 401);
    assert.deepEqual(await history(token), []);
    // Every number is covered, so each spin pays 3,600 of the 3,700 staked: a win below the stake.
    const bets = Array.from({ length: 37 }, (_, value) => ({ kind: 'number', value, amount: 100 }));
    const played = [];
    for (let i = 0; i < 3; i += 1) {
      const { data } = await srv.post('/api/games/roulette', { token, body: { bets } });
      assert.deepEqual([data.spin.number, data.spin.stake, data.spin.payout], [data.number, 3700, 3600]);
      played.unshift(data.spin);
    }
    assert.deepEqual(await history(token), played, 'newest first');
    assert.deepEqual(await history(other.token), []);
    const net = played.reduce((sum, s) => sum + s.payout - s.stake, 0);
    assert.equal(net, netOf(srv, id, 'roulette'), 'the history agrees with the ledger');
    assert.equal((await srv.post('/api/games/roulette', { token, body: { bets: [] } })).status, 400);
    assert.equal((await history(token)).length, 3, 'a refused spin leaves no record');
    writeFixture(srv.dataDir, (db) => {
      const add = db.prepare('INSERT INTO roulette_spins (user_id, number, stake, payout) VALUES (?, 7, 100, 0)');
      for (let i = 0; i < 60; i += 1) add.run(id);
    });
    assert.equal((await history(token)).length, 50);
  } finally { await srv.stop(); }
});

test('the public paytable answers for each slot and 404s for anything else', async () => {
  const srv = await startServer();
  try {
    const { data } = await srv.get('/api/games/slots/disco-cat/paytable');
    assert.ok(Object.keys(data.paytable).length === 8 && data.paylines.length > 0);
    assert.equal((await srv.get('/api/games/slots/not-a-game/paytable')).status, 404);
  } finally { await srv.stop(); }
});

test('the odds printed on the Sic Bo table are the odds the server pays', () => {
  const table = (file, name) => {
    const body = readFileSync(new URL(file, import.meta.url), 'utf8').split(name)[1].split('Object.freeze({')[1].split('})')[0];
    return Object.fromEntries([...body.replace(/\/\/.*$/gm, '').matchAll(/(\d+):\s*(\d+)/g)].map(([, sum, pays]) => [sum, Number(pays)]));
  };
  const shown = table('../src/casino/tables/SicBo.tsx', 'export const TOTAL_ODDS');
  const paid = table('./index.js', 'const SICBO_TOTAL_PAYS');
  assert.equal(Object.keys(shown).length, 14);
  assert.deepEqual(Object.fromEntries(Object.entries(shown).map(([sum, odds]) => [sum, odds + 1])), paid);
});

test('win particles are new objects each step and always run out', () => {
  const burst = emit({ kind: 'coin', x: 100, y: 100, count: 30 }, () => 0.5);
  assert.equal(burst.length, 30);
  const next = advance(burst, 0.016, 800);
  assert.notEqual(next[0], burst[0]);
  assert.equal(burst[0].age, 0);
  let list = burst;
  for (let i = 0; i < 400; i += 1) list = advance(list, 0.016, 800);
  assert.equal(list.length, 0);
});
