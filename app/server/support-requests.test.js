// SPDX-License-Identifier: AGPL-3.0-only
// The Help & Support contact form files a real request that staff can see and answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createSupportRequestRoutes, SUPPORT_LIMITS } from './support-requests.js';

const PLAYER = { id: 7, login: 'ana', nick: 'Ana' };
const OTHER = { id: 8, login: 'bo', nick: 'Bo' };
const ADMIN = { id: 1, login: 'owner', nick: 'Owner', is_admin: 1 };

function makeHarness(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, nick TEXT, is_admin INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), read_at TEXT);
  `);
  for (const u of [PLAYER, OTHER, ADMIN]) db.prepare('INSERT INTO users (id, login, nick, is_admin) VALUES (?, ?, ?, ?)').run(u.id, u.login, u.nick, u.is_admin || 0);
  const notified = [];
  const json = (res, status, body) => { res.status = status; res.body = body; };
  const handle = createSupportRequestRoutes({
    db,
    json,
    readBody: async (req) => req.body,
    requireUser: (req, res) => req.user || (json(res, 401, { error: 'unauthorized' }), null),
    requireAdmin: (req, res) => (req.user?.is_admin ? req.user : (json(res, 403, { error: 'admin only' }), null)),
    notifyUser: (id, event) => notified.push({ id, event }),
  });
  const call = async (method, path, user, body) => {
    const res = {};
    const handled = await handle({ method, user, body }, res, new URL(path, 'http://x'));
    return { handled, ...res };
  };
  return { db, call, notified };
}

const good = { subject: 'Cash-out question', message: 'My cash-out has not arrived yet.' };

test('a player files a support request and sees it in their own list', async (t) => {
  const { db, call } = makeHarness(t);
  const sent = await call('POST', '/api/support', PLAYER, good);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.ok, true);
  const row = db.prepare('SELECT * FROM support_requests WHERE id = ?').get(sent.body.id);
  assert.equal(row.user_id, PLAYER.id);
  assert.equal(row.subject, good.subject);
  assert.equal(row.body, good.message);
  assert.equal(row.status, 'open');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'support_request'").get().n, 1);

  await call('POST', '/api/support', OTHER, { subject: 'Other', message: 'Someone else asking a question.' });
  const mine = await call('GET', '/api/support', PLAYER);
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.requests.map((r) => r.subject), [good.subject]);
  assert.equal(mine.body.requests[0].status, 'open');
  assert.equal('body' in mine.body.requests[0], false, 'the list is a summary, not the message text');
});

test('the form needs a signed-in player and checks what was typed', async (t) => {
  const { call, db } = makeHarness(t);
  assert.equal((await call('POST', '/api/support', null, good)).status, 401);
  const cases = [
    [{ ...good, subject: '   ' }, /Subject is required/],
    [{ ...good, subject: 'x'.repeat(SUPPORT_LIMITS.subjectMax + 1) }, /Subject can be at most/],
    [{ ...good, subject: 'Tab\there' }, /Subject contains characters/],
    [{ ...good, message: 'too short' }, /Message needs at least 10 characters/],
    [{ ...good, message: 'x'.repeat(SUPPORT_LIMITS.messageMax + 1) }, /Message can be at most/],
    [{ ...good, message: 'Bell \u0007 in the text' }, /Message contains characters/],
    [{ subject: 5, message: good.message }, /Subject is required/],
  ];
  for (const [body, pattern] of cases) {
    const out = await call('POST', '/api/support', PLAYER, body);
    assert.equal(out.status, 400, JSON.stringify(body).slice(0, 60));
    assert.match(out.body.error, pattern);
  }
  const multiline = await call('POST', '/api/support', PLAYER, { ...good, message: 'Line one is here.\nLine two is here.' });
  assert.equal(multiline.status, 200, 'line breaks are allowed in the message');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM support_requests').get().n, 1);
});

test('a player can have only a few open requests at once', async (t) => {
  const { call } = makeHarness(t);
  for (let i = 0; i < SUPPORT_LIMITS.openPerPlayer; i++) assert.equal((await call('POST', '/api/support', PLAYER, good)).status, 200);
  const blocked = await call('POST', '/api/support', PLAYER, good);
  assert.equal(blocked.status, 429);
  assert.match(blocked.body.error, /open requests/);
  assert.equal((await call('POST', '/api/support', OTHER, good)).status, 200, 'the limit is per player');
});

test('staff see open requests first and answer them as a direct message', async (t) => {
  const { db, call, notified } = makeHarness(t);
  const first = (await call('POST', '/api/support', PLAYER, good)).body.id;
  const second = (await call('POST', '/api/support', OTHER, { subject: 'Club', message: 'How do I join a Club?' })).body.id;

  assert.equal((await call('GET', '/api/admin/support', PLAYER)).status, 403, 'players cannot read the queue');
  const queue = await call('GET', '/api/admin/support', ADMIN);
  assert.equal(queue.status, 200);
  assert.deepEqual(queue.body.requests.map((r) => r.id), [second, first]);
  assert.equal(queue.body.requests[1].nick, PLAYER.nick);
  assert.equal(queue.body.requests[1].body, good.message);

  const reply = await call('POST', `/api/admin/support/${first}`, ADMIN, { action: 'reply', message: 'It is on its way.' });
  assert.equal(reply.status, 200);
  const dm = db.prepare('SELECT * FROM direct_messages WHERE id = ?').get(reply.body.messageId);
  assert.equal(dm.from_id, ADMIN.id);
  assert.equal(dm.to_id, PLAYER.id);
  assert.match(dm.body, /Cash-out question/);
  assert.match(dm.body, /It is on its way\./);
  assert.ok(dm.body.length <= SUPPORT_LIMITS.messageBodyMax, 'the direct message fits the Messages limit');
  assert.deepEqual(notified, [{ id: PLAYER.id, event: { type: 'dm', from_id: ADMIN.id, nick: ADMIN.nick, messageId: reply.body.messageId } }]);
  const answered = db.prepare('SELECT status, answered_at FROM support_requests WHERE id = ?').get(first);
  assert.equal(answered.status, 'answered');
  assert.ok(answered.answered_at);

  const after = await call('GET', '/api/admin/support', ADMIN);
  assert.deepEqual(after.body.requests.map((r) => [r.id, r.status]), [[second, 'open'], [first, 'answered']]);
});

test('staff close a request, and a closed request takes no reply', async (t) => {
  const { db, call } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'nope' })).status, 400);
  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: '  ' })).status, 400);
  assert.equal((await call('POST', '/api/admin/support/999', ADMIN, { action: 'close' })).status, 404);

  const closed = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' });
  assert.equal(closed.status, 200);
  const row = db.prepare('SELECT status, closed_at, closed_by FROM support_requests WHERE id = ?').get(id);
  assert.equal(row.status, 'closed');
  assert.equal(row.closed_by, ADMIN.login);
  const late = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Too late.' });
  assert.equal(late.status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.equal((await call('POST', '/api/support', PLAYER, good)).status, 200, 'a closed request frees a slot');
});

test('a reply to a deleted account is refused', async (t) => {
  const { db, call } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  db.prepare("UPDATE users SET deleted_at = datetime('now') WHERE id = ?").run(PLAYER.id);
  const out = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Hello?' });
  assert.equal(out.status, 410);
  assert.equal(db.prepare("SELECT status FROM support_requests WHERE id = ?").get(id).status, 'open');
});

test('other paths are left to the rest of the server', async (t) => {
  const { call } = makeHarness(t);
  assert.equal((await call('GET', '/api/messages', PLAYER)).handled, false);
  assert.equal((await call('DELETE', '/api/support', PLAYER)).handled, false);
});

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('the Help page sends the form to the server and never shows a sign-in', () => {
  const page = read('../src/pages/Extras.tsx');
  assert.doesNotMatch(page, /admin123|admin \/ admin/, 'the FAQ must not print an admin login');
  assert.doesNotMatch(page, /title: 'Message sent'/, 'no success toast without a sent request');
  assert.match(page, /api\.support\.send\(/);
  assert.match(page, /api\.support\.mine\(/);
  assert.match(page, /#\/my-page\?tab=messages/, 'the page says where replies arrive');
  assert.match(page, /htmlFor="support-subject"/);
  assert.match(page, /htmlFor="support-message"/);
});

test('the server mounts the routes and the owner queue counts open requests', () => {
  const index = read('./index.js');
  assert.match(index, /createSupportRequestRoutes\(\{/);
  assert.match(index, /await handleSupportRequestRoute\(req, res, url\)/);
  const queue = read('./admin-support.js');
  assert.match(queue, /openSupportRequests: safeCount\(db, "SELECT COUNT\(\*\) AS n FROM support_requests WHERE status = 'open'"\)/);
  const admin = read('../src/pages/Admin.tsx');
  assert.match(admin, /key: 'support'/);
  assert.match(admin, /section === 'support' && <AdminSupportRequests \/>/);
  assert.match(admin, /attention\.openSupportRequests/);
});
