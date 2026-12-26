// SPDX-License-Identifier: AGPL-3.0-only
// The Help & Support contact form files a real request that staff can see and answer.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createSupportRequestRoutes, ensureSupportRequestTable, parseQueueCursor, SUPPORT_LIMITS } from './support-requests.js';
import { withQueuePage } from '../src/lib/supportQueue.ts';
import { clearIfUnchanged } from '../src/lib/drafts.ts';

const PLAYER = { id: 7, login: 'ana', nick: 'Ana' };
const OTHER = { id: 8, login: 'bo', nick: 'Bo' };
const ADMIN = { id: 1, login: 'owner', nick: 'Owner', is_admin: 1 };

function makeHarness(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, nick TEXT, is_admin INTEGER DEFAULT 0, deleted_at TEXT,
      banned INTEGER DEFAULT 0, chat_muted INTEGER DEFAULT 0);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), read_at TEXT);
  `);
  for (const u of [PLAYER, OTHER, ADMIN]) db.prepare('INSERT INTO users (id, login, nick, is_admin) VALUES (?, ?, ?, ?)').run(u.id, u.login, u.nick, u.is_admin || 0);
  const notified = [];
  const json = (res, status, body) => { res.status = status; res.body = body; };
  const current = (req) => (req.user ? db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(req.user.id) : null);
  const handle = createSupportRequestRoutes({
    db,
    json,
    // beforeBody stands in for whatever lands while the request body is still arriving.
    readBody: async (req) => { await req.beforeBody?.(); return req.body; },
    // Like the server, each check reads the account as it is now.
    requireUser: (req, res) => {
      const user = current(req);
      if (!user) return json(res, 401, { error: 'unauthorized' }), null;
      if (user.banned) return json(res, 403, { error: 'account banned' }), null;
      return user;
    },
    requireAdmin: (req, res) => {
      const user = current(req);
      return user?.is_admin ? user : (json(res, 403, { error: 'admin only' }), null);
    },
    notifyUser: (id, event) => notified.push({ id, event }),
  });
  const call = async (method, path, user, body, { beforeBody } = {}) => {
    const res = {};
    const handled = await handle({ method, user, body, beforeBody }, res, new URL(path, 'http://x'));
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
  assert.deepEqual(queue.body.requests.map((r) => r.id), [first, second], 'the request waiting longest comes first');
  assert.equal(queue.body.openCount, 2, 'the queue reports how many are waiting');
  assert.equal(queue.body.requests[0].nick, PLAYER.nick);
  assert.equal(queue.body.requests[0].body, good.message);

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
  assert.equal(after.body.openCount, 1, 'an answered request no longer counts as waiting');
});

test('the staff queue pages through every request: open oldest first, then the rest newest first', async (t) => {
  const { db, call } = makeHarness(t);
  const file = db.prepare("INSERT INTO support_requests (user_id, subject, body) VALUES (?, 'Old', 'Waiting a while.')");
  const open = SUPPORT_LIMITS.listAdmin + 5;
  for (let i = 0; i < open + 3; i++) file.run(PLAYER.id);
  db.prepare("UPDATE support_requests SET status = 'answered', answered_at = datetime('now') WHERE id = ?").run(open + 1);
  db.prepare("UPDATE support_requests SET status = 'closed', closed_at = datetime('now') WHERE id > ?").run(open + 1);

  const first = (await call('GET', '/api/admin/support', ADMIN)).body;
  assert.equal(first.openCount, open, 'the count covers every waiting request');
  assert.equal(first.requests.length, SUPPORT_LIMITS.listAdmin);
  assert.deepEqual([first.requests[0].id, first.requests.at(-1).id], [1, SUPPORT_LIMITS.listAdmin], 'oldest open first');
  assert.ok(first.nextAfter, 'more requests are waiting');
  assert.equal(first.requests[0].reply_key, undefined, 'the retry key stays on the server');

  const second = (await call('GET', `/api/admin/support?after=${encodeURIComponent(first.nextAfter)}`, ADMIN)).body;
  assert.deepEqual(second.requests.map((r) => [r.id, r.status]), [
    ...[1, 2, 3, 4, 5].map((n) => [SUPPORT_LIMITS.listAdmin + n, 'open']),
    [open + 1, 'answered'], [open + 3, 'closed'], [open + 2, 'closed'],
  ], 'the rest of the open requests, then answered, then closed, each newest first');
  assert.equal(second.nextAfter, null, 'nothing is left');

  assert.equal((await call('GET', '/api/admin/support?after=x', ADMIN)).status, 400);
  assert.deepEqual(parseQueueCursor(null), { after: [-1, 0] });
  assert.deepEqual(parseQueueCursor('2:-17'), { after: [2, -17] });
  for (const bad of ['3:1', '1', '1:2:3', '0:abc', '']) assert.ok(parseQueueCursor(bad).error, bad);
});

test('a request that changed while the staff pages loaded shows its later version, in its later place', () => {
  const open = (id) => ({ id, status: 'open' });
  const first = [open(1), open(2), open(3)];
  // Request 1 was closed by someone else before the second page loaded, so it comes back with the closed ones.
  const merged = withQueuePage(first, [open(4), { id: 1, status: 'closed' }]);
  assert.deepEqual(merged.map((r) => [r.id, r.status]), [[2, 'open'], [3, 'open'], [4, 'open'], [1, 'closed']]);
  assert.deepEqual(first.map((r) => r.id), [1, 2, 3], 'the loaded list is not changed in place');
  assert.deepEqual(withQueuePage([], [open(5)]), [open(5)]);
  const pane = readFileSync(new URL('../src/components/AdminSupportRequests.tsx', import.meta.url), 'utf8');
  assert.match(pane, /loaded = withQueuePage\(loaded, result\.requests\);/);
});

test('a player sees every open request of theirs, however many have come since', async (t) => {
  const { db, call } = makeHarness(t);
  const oldest = (await call('POST', '/api/support', PLAYER, good)).body.id;
  const file = db.prepare("INSERT INTO support_requests (user_id, subject, body, status) VALUES (?, 'Later', 'Already settled.', 'closed')");
  for (let i = 0; i < SUPPORT_LIMITS.listMine + 5; i++) file.run(PLAYER.id);
  const mine = (await call('GET', '/api/support', PLAYER)).body.requests;
  assert.equal(mine.length, SUPPORT_LIMITS.listMine + 1);
  assert.deepEqual([mine.at(-1).id, mine.at(-1).status], [oldest, 'open'], 'the old open request is still listed');
});

test('a retried reply is sent once, even after another reply, and a second close keeps who closed it', async (t) => {
  const { db, call } = makeHarness(t);
  db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(OTHER.id);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  const fromA = { action: 'reply', message: 'It is on its way.', replyKey: 'retry-key-aaa' };
  const fromB = { action: 'reply', message: 'One more thing.', replyKey: 'retry-key-bbb' };
  const sentA = await call('POST', `/api/admin/support/${id}`, ADMIN, fromA);
  const sentB = await call('POST', `/api/admin/support/${id}`, { id: OTHER.id }, fromB);
  const counts = () => [db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n,
    db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'support_reply'").get().n];
  assert.deepEqual(counts(), [2, 2], 'two replies, each with its own key, both go');
  for (const [body, sent, who] of [[fromA, sentA, ADMIN], [fromB, sentB, { id: OTHER.id }], [fromA, sentA, ADMIN]]) {
    const again = await call('POST', `/api/admin/support/${id}`, who, body);
    assert.equal(again.status, 200);
    assert.deepEqual([again.body.repeated, again.body.messageId], [true, sent.body.messageId], 'a retry reports its own reply');
  }
  assert.deepEqual(counts(), [2, 2], 'retries send nothing and log nothing');

  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' })).status, 200);
  const closedAt = db.prepare('SELECT closed_at, closed_by FROM support_requests WHERE id = ?').get(id);
  const twice = await call('POST', `/api/admin/support/${id}`, { id: OTHER.id }, { action: 'close' });
  assert.deepEqual([twice.status, twice.body.alreadyClosed], [200, true]);
  assert.deepEqual(db.prepare('SELECT closed_at, closed_by FROM support_requests WHERE id = ?').get(id), closedAt, 'the first closer stays');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'support_close'").get().n, 1);
  const retryAfterClose = await call('POST', `/api/admin/support/${id}`, ADMIN, fromA);
  assert.deepEqual([retryAfterClose.status, retryAfterClose.body.repeated], [200, true], 'a late retry still gets its receipt');
});

test('staff cannot answer their own request, as Messages sends nothing to yourself', async (t) => {
  const { db, call } = makeHarness(t);
  const id = (await call('POST', '/api/support', ADMIN, good)).body.id;
  const own = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Answering myself.', replyKey: 'self-key-123' });
  assert.equal(own.status, 409);
  assert.match(own.body.error, /another staff member/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0, 'nothing is sent');
  assert.equal(db.prepare('SELECT status FROM support_requests WHERE id = ?').get(id).status, 'open');
  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' })).status, 200, 'it can still be closed');
});

test('a support table made before reply receipts gains the receipt table', (t) => {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`CREATE TABLE support_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, subject TEXT NOT NULL,
    body TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', created_at TEXT NOT NULL DEFAULT (datetime('now')),
    answered_at TEXT, closed_at TEXT, closed_by TEXT)`);
  ensureSupportRequestTable(db);
  ensureSupportRequestTable(db);
  const columns = db.prepare('PRAGMA table_info(support_reply_receipts)').all().map((c) => c.name);
  assert.deepEqual(columns, ['request_id', 'reply_key', 'message_id', 'created_at']);
});

test('a filing is refused if the account is banned or deleted while the body arrives', async (t) => {
  const { db, call } = makeHarness(t);
  const banned = await call('POST', '/api/support', PLAYER, good, {
    beforeBody: () => db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(PLAYER.id),
  });
  assert.equal(banned.status, 403);
  const deleted = await call('POST', '/api/support', OTHER, good, {
    beforeBody: () => db.prepare("UPDATE users SET deleted_at = datetime('now') WHERE id = ?").run(OTHER.id),
  });
  assert.equal(deleted.status, 401);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM support_requests').get().n, 0, 'no request was filed');
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'support_request'").get().n, 0);
});

test('a close that lands while a reply is arriving wins, and no message is sent', async (t) => {
  const { db, call, notified } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  const closeDuringBody = () => call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' });
  const out = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Here is your answer.' }, { beforeBody: closeDuringBody });
  assert.equal(out.status, 409);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.deepEqual(notified, []);
  assert.equal(db.prepare('SELECT status FROM support_requests WHERE id = ?').get(id).status, 'closed');
});

test('a chat-muted staff account cannot reply, as in Messages', async (t) => {
  const { db, call, notified } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  db.prepare('UPDATE users SET chat_muted = 1 WHERE id = ?').run(ADMIN.id);
  const out = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Muted but trying.' });
  assert.equal(out.status, 403);
  assert.match(out.body.error, /muted/i);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.deepEqual(notified, []);
  assert.equal(db.prepare('SELECT status FROM support_requests WHERE id = ?').get(id).status, 'open');
  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' })).status, 200,
    'closing sends nothing, so a muted account may still close');
});

test('staff rights are checked again once the body arrives', async (t) => {
  const { db, call, notified } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;

  const muteDuringBody = () => { db.prepare('UPDATE users SET chat_muted = 1 WHERE id = ?').run(ADMIN.id); };
  const muted = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Sent as I was muted.' }, { beforeBody: muteDuringBody });
  assert.equal(muted.status, 403, 'muted while the reply arrived');
  db.prepare('UPDATE users SET chat_muted = 0 WHERE id = ?').run(ADMIN.id);

  const revokeDuringBody = () => { db.prepare('UPDATE users SET is_admin = 0 WHERE id = ?').run(ADMIN.id); };
  for (const body of [{ action: 'reply', message: 'Sent as I lost staff rights.' }, { action: 'close' }]) {
    db.prepare('UPDATE users SET is_admin = 1 WHERE id = ?').run(ADMIN.id);
    const out = await call('POST', `/api/admin/support/${id}`, ADMIN, body, { beforeBody: revokeDuringBody });
    assert.equal(out.status, 403, `${body.action}: staff rights removed while the body arrived`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.deepEqual(notified, []);
  assert.equal(db.prepare('SELECT status FROM support_requests WHERE id = ?').get(id).status, 'open');
});

test('a reply to a banned player is refused, as in Messages', async (t) => {
  const { db, call, notified } = makeHarness(t);
  const id = (await call('POST', '/api/support', PLAYER, good)).body.id;
  db.prepare('UPDATE users SET banned = 1 WHERE id = ?').run(PLAYER.id);
  const out = await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'reply', message: 'Hello?' });
  assert.equal(out.status, 409);
  assert.match(out.body.error, /banned/i);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages').get().n, 0);
  assert.deepEqual(notified, []);
  assert.equal(db.prepare('SELECT status FROM support_requests WHERE id = ?').get(id).status, 'open');
  assert.equal((await call('POST', `/api/admin/support/${id}`, ADMIN, { action: 'close' })).status, 200, 'staff can still close it');
});

test('a sent draft clears only if it still holds exactly what was sent', () => {
  assert.equal(clearIfUnchanged('Cash-out')('Cash-out'), '');
  assert.equal(clearIfUnchanged('Cash-out')('Cash-out '), 'Cash-out ', 'a space typed while sending is kept');
  assert.equal(clearIfUnchanged('Cash-out')('Cash-out question'), 'Cash-out question');
  assert.equal(clearIfUnchanged(' padded ')(' padded '), '', 'the untrimmed draft is what is compared');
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

test('the Help page sends the contact form to the server', () => {
  const page = read('../src/pages/Extras.tsx');
  assert.match(page, /<SupportContact \/>/);
  assert.doesNotMatch(page, /title: 'Message sent'/, 'no success toast without a sent request');
  const form = read('../src/components/SupportContact.tsx');
  assert.match(form, /api\.support\.send\(/);
  assert.match(form, /api\.support\.mine\(/);
  assert.match(form, /#\/my-page\?tab=messages/, 'the form says where replies arrive');
  assert.match(form, /htmlFor="support-subject"/);
  assert.match(form, /htmlFor="support-message"/);
  assert.match(form, /setSubject\(clearIfUnchanged\(draftSubject\)\)/, 'an edit made while sending is kept');
  assert.match(form, /setMessage\(clearIfUnchanged\(draftMessage\)\)/);
  assert.match(form, /api\.support\.send\(draftSubject\.trim\(\), draftMessage\.trim\(\)\)/);
  assert.match(form, /if \(turn !== loadTurn\.current\) return;/, 'a slow first load cannot hide a request just sent');
  assert.match(form, /if \(turn === loadTurn\.current\) setRequestsFailed\(true\);/);
});

test('a signed-out visitor can sign in and come back, or email support', () => {
  const form = read('../src/components/SupportContact.tsx');
  assert.match(form, /navigate\('\/login\?returnTo=support'\)/);
  assert.match(form, /mailto:support@openplayers\.live/, 'someone locked out still has a way to ask');
  assert.match(form, /if \(loading\)/, 'a signed-in player is not told to sign in while the session loads');
});

test('the staff pane keeps edits made while sending, and waits for one action at a time', () => {
  const pane = read('../src/components/AdminSupportRequests.tsx');
  assert.match(pane, /if \(\(all\[request\.id\] \|\| ''\) !== sent\) return all;/, 'a draft changed while sending is not cleared');
  assert.match(pane, /const busy = busyId !== null;/, 'every action button waits while any action runs');
  assert.doesNotMatch(pane, /busyId === request\.id/);
  const claim = pane.indexOf('const countTurn = countHooks.current.claimCountTurn?.();');
  assert.ok(claim > 0 && claim < pane.indexOf('await adminOwnerApi.supportRequests('), 'the count takes its turn when the load starts');
  assert.match(pane, /for \(let page = 0; page < pagesShown\.current; page \+= 1\)/, 'a refresh reloads every page opened');
  assert.match(pane, /Show more requests/);
  assert.match(pane, /const key = earlier && earlier\.text === sent \? earlier\.key : newReplyKey\(\);/, 'a retry of the same text reuses its key');
  assert.match(pane, /adminOwnerApi\.supportReply\(request\.id, sent, key\)/);
  assert.match(pane, /countHooks\.current\.onOpenCount\?\.\(waiting, countTurn\)/, 'the waiting count is reported each time the list loads');
  assert.match(pane, /useEffect\(\(\) => \(\) => \{ loadTurn\.current \+= 1; \}, \[\]\);/, 'leaving the pane drops loads still on their way');
  assert.match(pane, /const summary = openCount === null\n    \? \(loadFailed \? 'The queue could not be loaded\. Use Refresh to try again\. ' : 'Loading… '\)/,
    'an unknown count is never shown as zero');
  assert.doesNotMatch(pane, /setRequests\(\[\]\)/, 'a failed load never empties the list');
  assert.equal((pane.match(/if \(turn !== loadTurn\.current\) return;/g) || []).length, 2, 'an older load never overwrites a newer one');
});

test('the server mounts the routes and the owner queue counts open requests', () => {
  const index = read('./index.js');
  assert.match(index, /createSupportRequestRoutes\(\{/);
  assert.match(index, /await handleSupportRequestRoute\(req, res, url\)/);
  const queue = read('./admin-support.js');
  assert.match(queue, /openSupportRequests: countOrUnknown\(db, "SELECT COUNT\(\*\) AS n FROM support_requests WHERE status = 'open'"\)/);
  const admin = read('../src/pages/Admin.tsx');
  assert.match(admin, /key: 'support'/);
  assert.match(admin, /section === 'support' && <AdminSupportRequests claimCountTurn=\{claimSupportTurn\} onOpenCount=\{reportSupportCount\} \/>/);
  assert.match(admin, /const turn = claimSupportTurn\(\);/, 'the dashboard takes its turn from the same counter when it starts');
  assert.match(admin, /setSupportCount\(\(current\) => \(current && current\.turn > turn \? current : \{ count, turn \}\)\)/,
    'a reply or close updates the queue pill, and an older dashboard load never replaces it');
  assert.match(admin, /reportSupportCount\(attn\.openSupportRequests, turn\)/);
  assert.match(admin, /<b>\{supportWaiting\}<\/b> Support requests/);
});
