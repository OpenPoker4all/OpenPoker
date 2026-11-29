// Play Money reloads stop at 10,000; only the profit above it buys trophies, and trophies rank the leaderboard.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';
import { RELOAD_CEILING, TROPHIES, checkForge, checkTrophyGemBuy, forgeRecipe, checkReload, checkTrophyBuy, reloadRoom, trophyById, trophyFunds } from './trophies.js';
import { parseMetric, rankTrophyHolders, LEADERBOARD_METRICS } from './leaderboard.js';

const register = async (srv, login) => (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } })).data.token;
const setGems = (srv, login, gems) => {
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  try { db.prepare('UPDATE users SET gems = ? WHERE login = ?').run(gems, login); } finally { db.close(); }
};
const setBalance = (srv, login, cents) => {
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  try { db.prepare('UPDATE users SET balance = ? WHERE login = ?').run(cents, login); } finally { db.close(); }
};

test('the reload ceiling is 10,000 Play Money and only the excess is trophy money', () => {
  assert.equal(RELOAD_CEILING, 1_000_000);
  assert.equal(reloadRoom(600_000), 400_000);
  assert.equal(reloadRoom(1_500_000), 0);
  assert.equal(reloadRoom(-50), 1_000_050);
  assert.equal(trophyFunds(1_250_000), 250_000);
  assert.equal(trophyFunds(900_000), 0);
  assert.equal(trophyFunds(NaN), 0);
});

test('a reload may not lift the balance above 10,000', () => {
  assert.deepEqual(checkReload(400_000, 600_000), { ok: true });
  assert.equal(checkReload(400_001, 600_000).status, 400);
  assert.equal(checkReload(1, 1_000_000).status, 409);
});

test('trophies cost Play Money, award matching points and need profit above 10,000', () => {
  assert.deepEqual(TROPHIES.map((t) => t.playMoney), [
    5_000, 9_500, 23_000, 45_500, 90_000, 220_000, 420_000, 800_000,
    1_950_000, 3_800_000, 7_500_000, 18_000_000, 33_000_000, 62_000_000,
  ]);
  assert.equal(TROPHIES[0].name, 'Classic Trophy');
  assert.equal(TROPHIES[1].name, 'Special Trophy');
  for (const t of TROPHIES) assert.equal(t.cost, t.playMoney * 100), assert.equal(t.points, t.playMoney);
  assert.ok(Object.isFrozen(TROPHIES) && TROPHIES.every(Object.isFrozen));
  assert.equal(trophyById('nope'), null);
  const classic = trophyById('classic');
  assert.deepEqual(checkTrophyBuy(classic, 1_500_000), { ok: true });
  assert.equal(checkTrophyBuy(classic, 1_499_999).ok, false);
  assert.equal(checkTrophyBuy(null, 9_000_000).status, 400);
});

test('the leaderboard ranks Play Money trophies by default', () => {
  assert.equal(LEADERBOARD_METRICS[0], 'trophies');
  assert.equal(parseMetric(null), 'trophies');
  assert.equal(parseMetric('TROPHIES'), 'trophies');
});

test('the forge makes each trophy from two of the one two steps below plus one just below', () => {
  assert.equal(forgeRecipe('classic'), null);
  assert.deepEqual(forgeRecipe('special'), [{ kind: 'classic', count: 2 }]);
  assert.deepEqual(forgeRecipe('silver'), [{ kind: 'classic', count: 2 }, { kind: 'special', count: 1 }]);
  assert.deepEqual(forgeRecipe('grand'), [{ kind: 'legend', count: 2 }, { kind: 'crown', count: 1 }]);
  assert.equal(forgeRecipe('nope'), null);
  assert.deepEqual(checkForge('silver', [{ kind: 'classic', count: 2 }, { kind: 'special', count: 1 }]), { ok: true });
  const short = checkForge('silver', [{ kind: 'classic', count: 1 }, { kind: 'special', count: 1 }]);
  assert.equal(short.ok, false);
  assert.match(short.error, /2 x Classic Trophy/);
});

test('one more valuable trophy outranks any number of cheaper ones, like a medal table', () => {
  const rows = [
    { user_id: 1, nick: 'two_classics', kind: 'classic', n: 2 },
    { user_id: 2, nick: 'one_special', kind: 'special', n: 1 },
    { user_id: 3, nick: 'special_plus', kind: 'special', n: 1 },
    { user_id: 3, nick: 'special_plus', kind: 'classic', n: 1 },
    { user_id: 4, nick: 'many_classics', kind: 'classic', n: 50 },
    { user_id: 5, nick: 'unknown_kind', kind: 'retired', n: 9 },
  ];
  const ranked = rankTrophyHolders(rows);
  assert.deepEqual(ranked.map((h) => h.userId), [3, 2, 4, 1]);
  assert.deepEqual(ranked[0], { userId: 3, best: 'special', trophies: 2, value: 14_500 });
  assert.equal(ranked[2].value, 250_000, 'value is still shown, but does not decide the order');
});

test('buying trophies spends only profit, keeps 10,000 and puts the player on the leaderboard', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'trophy_hunter');
    const rival = await register(srv, 'trophy_rival');

    const broke = await srv.post('/api/trophies/buy', { token, body: { id: 'classic' } });
    assert.equal(broke.status, 400, 'a new player with 6,000 has no profit to spend');
    assert.match(broke.data.error, /above 10,000/);

    setBalance(srv, 'trophy_hunter', 2_500_000); // won 15,000 above the ceiling
    const shop = await srv.get('/api/trophies', { token });
    assert.equal(shop.data.funds, 1_500_000);
    assert.equal(shop.data.trophies.length, 14);

    const special = await srv.post('/api/trophies/buy', { token, body: { id: 'special' } });
    assert.equal(special.status, 200);
    assert.equal(special.data.balance, 1_550_000);
    assert.equal(special.data.points, 9_500);
    const classic = await srv.post('/api/trophies/buy', { token, body: { id: 'classic' } });
    assert.equal(classic.status, 200);
    assert.equal(classic.data.balance, 1_050_000);
    const tooMuch = await srv.post('/api/trophies/buy', { token, body: { id: 'classic' } });
    assert.equal(tooMuch.status, 400, 'only 500 Play Money of profit is left');
    assert.equal(await srv.balance(token), 1_050_000);

    const mine = await srv.get('/api/trophies', { token });
    assert.equal(mine.data.points, 14_500);
    assert.deepEqual([...mine.data.owned].sort((a, b) => a.kind.localeCompare(b.kind)), [{ kind: 'classic', count: 1 }, { kind: 'special', count: 1 }]);

    // Forge: buy one more Classic, then 2 Classic + 1 Special become a Silver Trophy.
    setBalance(srv, 'trophy_hunter', 1_500_000);
    assert.equal((await srv.post('/api/trophies/buy', { token, body: { id: 'classic' } })).status, 200);
    const noSilver = await srv.post('/api/trophies/forge', { token, body: { id: 'gold' } });
    assert.equal(noSilver.status, 400);
    const forged = await srv.post('/api/trophies/forge', { token, body: { id: 'silver' } });
    assert.equal(forged.status, 200);
    assert.equal(forged.data.points, 23_000);
    assert.deepEqual(forged.data.owned, [{ kind: 'silver', count: 1 }]);
    const again = await srv.post('/api/trophies/forge', { token, body: { id: 'silver' } });
    assert.equal(again.status, 400, 'the ingredients were used up');

    // Losing it all and reloading keeps the trophies and the leaderboard place.
    setBalance(srv, 'trophy_hunter', 0);
    const reload = await srv.post('/api/cashier/deposit', { token, body: { amount: 1_000_000 }, headers: { 'idempotency-key': 'reload-1' } });
    assert.equal(reload.status, 200);
    const board = await srv.get('/api/leaderboard', { token: rival });
    assert.equal(board.data.metric, 'trophies');
    assert.equal(board.data.leaders[0].nick, 'trophy_hunter');
    assert.equal(board.data.leaders[0].value, 23_000);
    assert.equal(board.data.leaders[0].best, 'silver');
    const me = await srv.get('/api/leaderboard?metric=trophies', { token });
    assert.deepEqual(me.data.me, { rank: 1, value: 23_000 });
  } finally { await srv.stop(); }
});

test('DanGG Rewards opens the Trophy Store where the GEM Store was, and the leaderboard starts on trophies', async () => {
  const fs = await import('node:fs');
  const root = path.resolve(import.meta.dirname, '..');
  const rewards = fs.readFileSync(path.join(root, 'src/pages/Rewards.tsx'), 'utf8');
  assert.match(rewards, /\['store', 'Trophy Store'\]/);
  assert.match(rewards, /<TrophyStore \/>/);
  assert.doesNotMatch(rewards, /GemStore/);
  assert.match(rewards, /useState<LeaderMetric>\('trophies'\)/);
  const store = fs.readFileSync(path.join(root, 'src/components/ocean/TrophyStore.tsx'), 'utf8');
  assert.match(store, /api\.buyTrophy\(t\.id, pay\)/);
  assert.match(store, /GEMs/);
  assert.match(store, /api\.forgeTrophy\(/);
});

test('every trophy also has a GEM price equal to its Play Money price', () => {
  for (const t of TROPHIES) assert.equal(t.gems, t.playMoney);
  const classic = trophyById('classic');
  assert.deepEqual(checkTrophyGemBuy(classic, 5_000), { ok: true });
  const short = checkTrophyGemBuy(classic, 4_999);
  assert.equal(short.status, 400);
  assert.match(short.error, /5,000 GEMs/);
  assert.equal(checkTrophyGemBuy(null, 1e9).status, 400);
});

test('GEMs buy trophies without touching Play Money, and those trophies rank and forge like any other', async () => {
  const srv = await startServer();
  try {
    const token = await register(srv, 'gem_hunter');
    const before = await srv.balance(token);
    const none = await srv.post('/api/trophies/buy', { token, body: { id: 'classic', pay: 'gems' } });
    assert.equal(none.status, 400);
    assert.match(none.data.error, /GEMs/);

    setGems(srv, 'gem_hunter', 20_000);
    assert.equal((await srv.get('/api/trophies', { token })).data.gems, 20_000);
    const first = await srv.post('/api/trophies/buy', { token, body: { id: 'special', pay: 'gems' } });
    assert.equal(first.status, 200);
    assert.equal(first.data.gems, 10_500);
    assert.equal(first.data.points, 9_500);
    assert.equal(await srv.balance(token), before, 'Play Money is untouched');
    for (let i = 0; i < 2; i++) assert.equal((await srv.post('/api/trophies/buy', { token, body: { id: 'classic', pay: 'gems' } })).status, 200);
    const broke = await srv.post('/api/trophies/buy', { token, body: { id: 'classic', pay: 'gems' } });
    assert.equal(broke.status, 400, 'only 500 GEMs are left');
    assert.equal((await srv.get('/api/trophies', { token })).data.gems, 500);

    assert.equal((await srv.post('/api/trophies/forge', { token, body: { id: 'silver' } })).status, 200);
    const board = await srv.get('/api/leaderboard?metric=trophies', { token });
    assert.deepEqual(board.data.me, { rank: 1, value: 23_000 });

    const bad = await srv.post('/api/trophies/buy', { token, body: { id: 'classic', pay: 'bitcoin' } });
    assert.equal(bad.status, 400);
  } finally { await srv.stop(); }
});
