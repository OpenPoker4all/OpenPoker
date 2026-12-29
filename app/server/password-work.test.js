// SPDX-License-Identifier: AGPL-3.0-only
// Password hashing must not hold the tables, and requests sent together must not slip past a limit.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, scryptSync } from 'node:crypto';
import { checkPasswordAsync, createPasswordTurns, hashPasswordAsync } from './password-work.js';
import { openFixtureDb, startServer } from './test-helpers.js';

const count = (answers, status) => answers.filter((a) => a.status === status).length;
const together = (n, send) => Promise.all(Array.from({ length: n }, (_, i) => send(i)));

test('passwords stored before the change still open the account, and wrong ones do not', async () => {
  const salt = randomBytes(16).toString('hex');
  const stored = `${salt}:${scryptSync('secret12', salt, 32).toString('hex')}`;
  assert.equal(await checkPasswordAsync('secret12', stored), true);
  assert.equal(await checkPasswordAsync('secret13', stored), false);
  assert.equal(await checkPasswordAsync('secret12', await hashPasswordAsync('secret12')), true);
  for (const unusable of ['', null, 'bot-account', `${salt}:`]) assert.equal(await checkPasswordAsync('secret12', unusable), false);
});

test('the main thread keeps working while a password is hashed', async () => {
  let ticks = 0;
  const timer = setInterval(() => { ticks += 1; }, 1);
  try { for (let i = 0; i < 5; i += 1) await hashPasswordAsync('secret12'); } finally { clearInterval(timer); }
  assert.ok(ticks > 5, `${ticks} timers ran`);
});

test('turns run one at a time in order, survive a failed one, and refuse when too many wait', async () => {
  const takeTurn = createPasswordTurns({ maxWaiting: 3 });
  const seen = [];
  const step = (name, fail = false) => takeTurn(async () => {
    seen.push(`${name} starts`);
    await new Promise((resolve) => setTimeout(resolve, 5));
    seen.push(`${name} ends`);
    if (fail) throw new Error('failed turn');
    return name;
  });
  const [a, b, c, refused] = await Promise.allSettled([step('a'), step('b', true), step('c'), step('d')]);
  assert.deepEqual([a.value, b.reason.message, c.value, refused.reason.status], ['a', 'failed turn', 'c', 503]);
  assert.deepEqual(seen, ['a starts', 'a ends', 'b starts', 'b ends', 'c starts', 'c ends']);
  assert.equal(await step('e'), 'e');
});

test('one network cannot take every place, and its places come back', async () => {
  const takeTurn = createPasswordTurns({ maxWaiting: 10, maxPerClient: 2 });
  const pause = () => new Promise((resolve) => setTimeout(resolve, 5));
  const greedy = Array.from({ length: 4 }, () => takeTurn(pause, 'one'));
  const settled = Promise.allSettled([...greedy, takeTurn(pause, 'other'), takeTurn(pause)]);
  assert.deepEqual((await settled).map((r) => r.reason?.status ?? 'done'), ['done', 'done', 503, 503, 'done', 'done']);
  await takeTurn(pause, 'one');
});

test('requests sent together stay within every attempt limit and use a code or a name once', async () => {
  const srv = await startServer({ env: { GGPOKER_REGISTER_LIMIT_PER_HOUR: '50' } });
  try {
    const join = (login) => srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } });
    const [first, second] = [await join('turn_one'), await join('turn_two')];

    const wrong = await together(20, () => srv.post('/api/auth/login', { body: { login: 'turn_one', password: 'wrong-one' } }));
    assert.deepEqual([count(wrong, 400), count(wrong, 429)], [10, 10]);

    const checks = await together(9, () => srv.post('/api/password', { token: first.data.token, body: { current: 'wrong-one', next: 'secret13' } }));
    assert.deepEqual([count(checks, 400), count(checks, 429)], [5, 4]);

    const { data: { code } } = await srv.post('/api/account/recovery', { token: second.data.token, body: { password: 'secret12' } });
    const used = await together(4, (i) => srv.post('/api/auth/recover', { body: { login: 'turn_two', code, password: `recovered${i}` } }));
    assert.deepEqual([count(used, 200), count(used, 400)], [1, 3]);

    const names = await together(4, () => join('turn_three'));
    assert.deepEqual([count(names, 200), count(names, 400)], [1, 3]);
    const guests = await together(4, () => srv.post('/api/auth/guest', { body: {} }));
    assert.equal(count(guests, 200), 4);
    assert.equal(new Set(guests.map((g) => g.data.user.nick)).size, 4);
  } finally { await srv.stop(); }
});

test('an account locked or signed out while its password is checked gets no session and no new password', async () => {
  const srv = await startServer({ env: { GGPOKER_REGISTER_LIMIT_PER_HOUR: '50' } });
  try {
    const { data } = await srv.post('/api/auth/register', { body: { login: 'locked_one', nick: 'Locked One', password: 'secret12' } });
    const admin = await srv.login('admin', 'admin123');
    const before = passwordOf(srv, data.user.id);
    const signIns = together(12, () => srv.post('/api/auth/login', { body: { login: 'locked_one', password: 'secret12' } }));
    const change = srv.post('/api/password', { token: data.token, body: { current: 'secret12', next: 'secret13' } });
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Through the server, as in real use. A second process could write between the server's last look at the account and the new session.
    assert.equal((await srv.post(`/api/admin/users/${data.user.id}`, { token: admin, body: { action: 'ban', reason: 'Locked during sign-in' } })).status, 200);
    const lockedAt = Date.now();
    const answers = await signIns;
    assert.ok(count(answers, 403) > 0, `some sign-ins were still waiting ${Date.now() - lockedAt} ms after the lock`);
    assert.equal((await change).status, 401);
    const db = openFixtureDb(srv.dataDir);
    try { assert.equal(db.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id=?').get(data.user.id).n, 0); } finally { db.close(); }
    assert.equal(passwordOf(srv, data.user.id), before);
  } finally { await srv.stop(); }
});

function passwordOf(srv, id) {
  const db = openFixtureDb(srv.dataDir);
  try { return db.prepare('SELECT password FROM users WHERE id=?').get(id).password; } finally { db.close(); }
}
