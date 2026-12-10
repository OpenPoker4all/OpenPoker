// Daily Leaderboard prizes are paid quietly at the next point event. The player must be
// told: a bell item for each recent prize, and a live event that the app turns into a toast.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';
import { NOTICE_DAYS, prizeEvent, prizeNoticeItem, prizeSummary } from './daily-leaderboard-notice.js';

test('the memo becomes a plain summary: place, game, stakes and day', () => {
  assert.equal(prizeSummary('Daily Leaderboard holdem:1000/2000 2026-12-08: #1'), "#1 on the Hold'em 10/20 Daily Leaderboard for 8 Dec");
  assert.equal(prizeSummary('Daily Leaderboard shortdeck:500/1000 2026-12-08: #3'), '#3 on the Short Deck 5/10 Daily Leaderboard for 8 Dec');
});

test('an unexpected memo is shown as it is', () => {
  assert.equal(prizeSummary('Daily Leaderboard something new'), 'Daily Leaderboard something new');
  assert.equal(prizeSummary(null), 'Daily Leaderboard prize');
});

test('a paid prize becomes one bell item keyed by its transaction', () => {
  const item = prizeNoticeItem({ id: 41, amount: 300000, memo: 'Daily Leaderboard holdem:1000/2000 2026-12-08: #1', created_at: '2026-12-09 22:20:58' });
  assert.deepEqual(item, {
    key: 'prize:41', kind: 'prize', icon: '🏅', title: 'You won 3,000.00 Play',
    body: "#1 on the Hold'em 10/20 Daily Leaderboard for 8 Dec", link: '/cashier', created_at: '2026-12-09 22:20:58',
  });
});

test('the live event carries the amount and the summary', () => {
  assert.deepEqual(prizeEvent(150000, 'Daily Leaderboard shortdeck:500/1000 2026-12-08: #1'), {
    type: 'daily_leaderboard_prize', amount: 150000, title: 'You won 1,500.00 Play', body: '#1 on the Short Deck 5/10 Daily Leaderboard for 8 Dec',
  });
});

test('the bell lists recent Daily Leaderboard prizes and they can be marked read', async () => {
  assert.equal(NOTICE_DAYS, 7);
  const server = await startServer();
  try {
    const token = await server.login('DansiDanutz', 'ggpoker');
    const db = new DatabaseSync(path.join(server.dataDir, 'ggpoker.db'));
    const uid = db.prepare('SELECT id FROM users WHERE nick = ?').get('DansiDanutz').id;
    const add = db.prepare("INSERT INTO transactions (user_id, kind, amount, balance_after, memo, created_at) VALUES (?, 'daily_leaderboard', ?, 0, ?, datetime('now', ?))");
    const fresh = add.run(uid, 300000, 'Daily Leaderboard holdem:1000/2000 2026-12-08: #1', '-1 hours').lastInsertRowid;
    add.run(uid, 150000, 'Daily Leaderboard omaha:500/1000 2026-11-20: #1', '-10 days');
    db.close();

    const first = (await server.get('/api/notifications', { token })).data;
    const prizes = first.items.filter((i) => i.kind === 'prize');
    assert.deepEqual(prizes.map((i) => i.key), [`prize:${fresh}`], 'only prizes from the last week');
    assert.equal(prizes[0].title, 'You won 3,000.00 Play');

    await server.post('/api/notifications/read', { token, body: { keys: [`prize:${fresh}`] } });
    const after = (await server.get('/api/notifications', { token })).data;
    assert.equal(after.items.some((i) => i.kind === 'prize'), false);
  } finally { await server.stop(); }
});

test('the app turns the live event into a reward toast that opens the Cashier', async () => {
  const { isPrizeEvent, prizeToast } = await import('../src/lib/prizeToast.ts');
  const evt = prizeEvent(300000, 'Daily Leaderboard holdem:1000/2000 2026-12-08: #1');
  assert.equal(isPrizeEvent(evt), true);
  assert.equal(isPrizeEvent({ type: 'friend' }), false);
  assert.equal(isPrizeEvent(null), false);
  assert.deepEqual(prizeToast(evt), { kind: 'reward', title: 'You won 3,000.00 Play', body: "#1 on the Hold'em 10/20 Daily Leaderboard for 8 Dec", link: '/cashier' });
});
