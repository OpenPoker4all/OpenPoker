// SPDX-License-Identifier: AGPL-3.0-only
// Help & Support requests. The contact form files a request here. Staff answer it with a direct
// message, so the reply arrives in the player's Messages, and close it when it is done. Open
// requests count in the Owner Attention Queue, so a message never waits unseen.

export const SUPPORT_LIMITS = Object.freeze({
  subjectMax: 120,
  messageMin: 10,
  messageMax: 2000,
  replyMax: 400,
  // The Messages inbox keeps 500 characters a message; a reply plus its "Re:" line fits.
  messageBodyMax: 500,
  replySubjectMax: 80,
  openPerPlayer: 3,
  listMine: 20,
  listAdmin: 200,
});

const SINGLE_LINE_UNSAFE = /[\u0000-\u001f\u007f]/;
// Line breaks and tabs are fine inside a message; other control characters are not.
const MULTI_LINE_UNSAFE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

export function ensureSupportRequestTable(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS support_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    subject TEXT NOT NULL,
    body TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','answered','closed')),
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    answered_at TEXT,
    closed_at TEXT,
    closed_by TEXT
  );
  CREATE INDEX IF NOT EXISTS support_requests_status ON support_requests(status, id);
  CREATE INDEX IF NOT EXISTS support_requests_user ON support_requests(user_id, status);
  -- One receipt per reply sent with a key, so a retry of any of them, not only the latest, sends nothing again.
  CREATE TABLE IF NOT EXISTS support_reply_receipts (
    request_id INTEGER NOT NULL,
    reply_key TEXT NOT NULL,
    message_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (request_id, reply_key)
  );`);
}

const REPLY_KEY = /^[A-Za-z0-9-]{8,64}$/;
const QUEUE_CURSOR = /^([0-2]):(-?\d{1,15})$/;

/** Where the next page of the staff queue starts: after the given place, or from the top. */
export function parseQueueCursor(value) {
  if (value === null || value === undefined) return { after: [-1, 0] };
  const match = QUEUE_CURSOR.exec(String(value));
  return match ? { after: [Number(match[1]), Number(match[2])] } : { error: 'after must be a queue position' };
}

function cleanText(value, label, min, max, { multiline = false } = {}) {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return { error: `${label} is required.` };
  if (text.length < min) return { error: `${label} needs at least ${min} characters.` };
  if (text.length > max) return { error: `${label} can be at most ${max} characters.` };
  if ((multiline ? MULTI_LINE_UNSAFE : SINGLE_LINE_UNSAFE).test(text)) return { error: `${label} contains characters that cannot be sent.` };
  return { text };
}

function replyBody(subject, reply) {
  const shortSubject = subject.length > SUPPORT_LIMITS.replySubjectMax
    ? `${subject.slice(0, SUPPORT_LIMITS.replySubjectMax - 1)}…`
    : subject;
  return `Re: ${shortSubject} — ${reply}`;
}

// SAVEPOINT nests inside a caller's transaction and also works on its own.
function atomic(db, work) {
  db.exec('SAVEPOINT support_request');
  try {
    const out = work();
    db.exec('RELEASE support_request');
    return out;
  } catch (error) {
    db.exec('ROLLBACK TO support_request');
    db.exec('RELEASE support_request');
    throw error;
  }
}

export function createSupportRequestRoutes({ db, json, readBody, requireUser, requireAdmin, notifyUser }) {
  ensureSupportRequestTable(db);
  const audit = (actor, action, detail) =>
    db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)').run(actor, action, JSON.stringify(detail));

  async function fileRequest(req, res) {
    if (!requireUser(req, res)) return;
    const body = await readBody(req);
    // Check the account again once the body is in: a ban or deletion may have landed meanwhile.
    const user = requireUser(req, res);
    if (!user) return;
    const subject = cleanText(body?.subject, 'Subject', 1, SUPPORT_LIMITS.subjectMax);
    if (subject.error) return json(res, 400, { error: subject.error });
    const message = cleanText(body?.message, 'Message', SUPPORT_LIMITS.messageMin, SUPPORT_LIMITS.messageMax, { multiline: true });
    if (message.error) return json(res, 400, { error: message.error });
    const open = Number(db.prepare("SELECT COUNT(*) AS n FROM support_requests WHERE user_id = ? AND status = 'open'").get(user.id).n);
    if (open >= SUPPORT_LIMITS.openPerPlayer) {
      return json(res, 429, { error: `You already have ${open} open requests. Support will answer those first.` });
    }
    const id = atomic(db, () => {
      const info = db.prepare('INSERT INTO support_requests (user_id, subject, body) VALUES (?, ?, ?)').run(user.id, subject.text, message.text);
      const requestId = Number(info.lastInsertRowid);
      audit(user.login, 'support_request', { requestId });
      return requestId;
    });
    return json(res, 200, { ok: true, id });
  }

  function listMine(req, res) {
    const user = requireUser(req, res);
    if (!user) return;
    // Every open request, however old, and the most recent ones besides.
    const requests = db.prepare(`SELECT id, subject, status, created_at, answered_at, closed_at
      FROM support_requests WHERE user_id = ? AND (status = 'open'
        OR id IN (SELECT id FROM support_requests WHERE user_id = ? ORDER BY id DESC LIMIT ?))
      ORDER BY id DESC`).all(user.id, user.id, SUPPORT_LIMITS.listMine);
    return json(res, 200, { requests });
  }

  /**
   * One page of the staff queue: open requests oldest first, then answered, then closed, each newest first.
   * A place in that order is "group:rank"; nextAfter is where the next page starts, or null at the end.
   */
  function listAll(req, res, url) {
    const admin = requireAdmin(req, res);
    if (!admin) return;
    const cursor = parseQueueCursor(url.searchParams.get('after'));
    if (cursor.error) return json(res, 400, { error: cursor.error });
    const limit = SUPPORT_LIMITS.listAdmin;
    const rows = db.prepare(`SELECT * FROM (
        SELECT s.*, u.nick, u.login, CASE s.status WHEN 'open' THEN 0 WHEN 'answered' THEN 1 ELSE 2 END AS queue_group,
          CASE WHEN s.status = 'open' THEN s.id ELSE -s.id END AS queue_rank
        FROM support_requests s LEFT JOIN users u ON u.id = s.user_id
      ) WHERE (queue_group, queue_rank) > (?, ?) ORDER BY queue_group, queue_rank LIMIT ?`).all(...cursor.after, limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextAfter = rows.length > limit && last ? `${last.queue_group}:${last.queue_rank}` : null;
    const requests = page.map(({ queue_group: _group, queue_rank: _rank, ...request }) => request);
    // The full count, not just the open rows that fit in the list, so the admin badge can be refreshed from here.
    const openCount = db.prepare("SELECT COUNT(*) AS n FROM support_requests WHERE status = 'open'").get().n;
    return json(res, 200, { requests, openCount, nextAfter });
  }

  function reply(res, admin, request, text, key) {
    // A reply is a direct message, so it follows the Messages rule: a chat-muted account sends none.
    if (admin.chat_muted) return json(res, 403, { error: 'Chat is muted for this account, so it cannot send replies.' });
    // A retry of a reply that already went through (its answer was lost on the way) sends nothing again.
    const replyKey = typeof key === 'string' && REPLY_KEY.test(key) ? key : null;
    const receipt = replyKey
      ? db.prepare('SELECT message_id FROM support_reply_receipts WHERE request_id = ? AND reply_key = ?').get(request.id, replyKey)
      : null;
    if (receipt) return json(res, 200, { ok: true, messageId: receipt.message_id, repeated: true });
    if (request.status === 'closed') return json(res, 409, { error: 'This request is closed.' });
    // Messages sends nothing to yourself, and neither does a reply: another staff member answers it.
    if (Number(request.user_id) === Number(admin.id)) {
      return json(res, 409, { error: 'This is your own request, so another staff member needs to answer it. You can close it.' });
    }
    const reply = cleanText(text, 'Reply', 1, SUPPORT_LIMITS.replyMax, { multiline: true });
    if (reply.error) return json(res, 400, { error: reply.error });
    const player = db.prepare('SELECT id, banned FROM users WHERE id = ? AND deleted_at IS NULL').get(request.user_id);
    if (!player) return json(res, 410, { error: 'This player has deleted their account.' });
    // Messages delivers nothing to a banned player, and neither does a reply.
    if (player.banned) return json(res, 409, { error: 'This player is banned, so a reply cannot be sent. Close the request instead.' });
    const messageId = atomic(db, () => {
      const info = db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?, ?, ?)')
        .run(admin.id, request.user_id, replyBody(request.subject, reply.text));
      const dmId = Number(info.lastInsertRowid);
      db.prepare("UPDATE support_requests SET status = 'answered', answered_at = datetime('now') WHERE id = ?").run(request.id);
      if (replyKey) {
        db.prepare('INSERT INTO support_reply_receipts (request_id, reply_key, message_id) VALUES (?, ?, ?)').run(request.id, replyKey, dmId);
      }
      audit(admin.login, 'support_reply', { requestId: request.id, messageId: dmId });
      return dmId;
    });
    notifyUser?.(request.user_id, { type: 'dm', from_id: admin.id, nick: admin.nick, messageId });
    return json(res, 200, { ok: true, messageId });
  }

  function close(res, admin, request) {
    // Closing twice changes nothing, so the queue still shows who closed it first.
    if (request.status === 'closed') return json(res, 200, { ok: true, alreadyClosed: true });
    atomic(db, () => {
      db.prepare("UPDATE support_requests SET status = 'closed', closed_at = datetime('now'), closed_by = ? WHERE id = ?").run(admin.login, request.id);
      audit(admin.login, 'support_close', { requestId: request.id });
    });
    return json(res, 200, { ok: true });
  }

  async function act(req, res, id) {
    if (!requireAdmin(req, res)) return;
    const body = await readBody(req);
    // Check the account again once the body is in: it may have been revoked or muted meanwhile.
    const admin = requireAdmin(req, res);
    if (!admin) return;
    // Read the request only once the body is in: another action (a close) may have landed while it arrived.
    const request = db.prepare('SELECT * FROM support_requests WHERE id = ?').get(id);
    if (!request) return json(res, 404, { error: 'Support request not found.' });
    if (body?.action === 'reply') return reply(res, admin, request, body.message, body.replyKey);
    if (body?.action === 'close') return close(res, admin, request);
    return json(res, 400, { error: 'Action must be reply or close.' });
  }

  return async function handleSupportRequestRoute(req, res, url) {
    const p = url.pathname;
    if (p === '/api/support' && req.method === 'POST') { await fileRequest(req, res); return true; }
    if (p === '/api/support' && req.method === 'GET') { listMine(req, res); return true; }
    if (p === '/api/admin/support' && req.method === 'GET') { listAll(req, res, url); return true; }
    const match = /^\/api\/admin\/support\/(\d+)$/.exec(p);
    if (match && req.method === 'POST') { await act(req, res, Number(match[1])); return true; }
    return false;
  };
}
