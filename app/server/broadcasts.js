// SPDX-License-Identifier: AGPL-3.0-only
/**
 * One message to many players, as a direct message each reads in their own language.
 *
 *   GET  /api/admin/messages              every message with how many got and read it
 *   POST /api/admin/messages              save a draft; `{ id, delete }` removes one
 *   POST /api/admin/messages/preview      how many players a draft reaches
 *   POST /api/admin/messages/<id>/send    now, or at `send_at`
 *   POST /api/admin/messages/<id>/stop    nobody else gets it
 *
 * The audience is fixed when sending starts. It goes out in steps, and each step records who got it in the
 * same transaction, so a restart carries on where it stopped and nobody gets it twice.
 */
import { DAY_MS, needsHistory, parseAudience, timeOf } from './campaign-rules.js';
import { readAside } from './database-files.js';

const ADMIN = '/api/admin/messages';
const ACTION = /^\/api\/admin\/messages\/(\d{1,15})\/(send|stop)$/;
const BATCH = 200;
const MAX_BODY = 500; // As for any direct message.
const MAX_AHEAD_DAYS = 60;
const MAX_LISTED = 200;
const LATE_MS = 5 * 60_000; // A minute chosen a moment ago is still "now".
const BASE = 'en';
/** The languages of src/lib/i18n.tsx. */
export const LANGUAGES = Object.freeze(['en', 'ro', 'de', 'fr', 'es', 'pt-br', 'ru', 'zh-cn', 'ja', 'ko', 'tr', 'pl', 'zh-tw', 'vi', 'id', 'th', 'sv', 'et', 'lv', 'da', 'fi', 'cs', 'nl', 'hu', 'uk-ua', 'lt', 'ar', 'bs-ba', 'bg', 'el']);
const CONTROL = /[\u0000-\u0009\u000b-\u001f]/;

const refuse = (status, error) => { throw Object.assign(new Error(error), { refusal: { status, body: { error } } }); };
const parsedOr = (text, fallback) => { try { return JSON.parse(text) ?? fallback; } catch { return fallback; } };

export function ensureBroadcasts(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, texts TEXT NOT NULL,
      audience TEXT NOT NULL, audience_days INTEGER NOT NULL, audience_players TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','scheduled','sending','sent','stopped')),
      send_at TEXT, sender_id INTEGER, starts_at TEXT, first_row INTEGER, window_row INTEGER, last_user INTEGER NOT NULL DEFAULT 0, newest_user INTEGER,
      finished_at TEXT, created_by TEXT NOT NULL, created_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_broadcasts_status ON broadcasts(status);
    CREATE TABLE IF NOT EXISTS broadcast_deliveries (
      broadcast_id INTEGER NOT NULL, user_id INTEGER NOT NULL, message_id INTEGER NOT NULL, PRIMARY KEY (broadcast_id, user_id)) WITHOUT ROWID;`);
}

function parseTexts(value) {
  const texts = {};
  for (const language of LANGUAGES) {
    const text = String(value?.[language] ?? '').replace(/\r\n?/g, '\n').trim();
    if (!text) continue;
    if (text.length > MAX_BODY) refuse(400, `Each text can have at most ${MAX_BODY} characters (${language})`);
    if (CONTROL.test(text)) refuse(400, `The text has characters that cannot be sent (${language})`);
    texts[language] = text;
  }
  return texts[BASE] ? texts : refuse(400, 'Write the English text: players without a text in their language get it');
}

function parseMessage(body) {
  const title = String(body.title ?? '').trim();
  if (!title || title.length > 80 || CONTROL.test(title)) refuse(400, 'Give the message a name of up to 80 characters');
  try { return { title, texts: JSON.stringify(parseTexts(body.texts)), ...parseAudience(body) }; }
  catch (error) { return error.isInput ? refuse(400, error.message) : (() => { throw error; })(); }
}

/** The text for a player who uses `language`, or the English one. */
export const textFor = (texts, language) => texts[String(language ?? '').toLowerCase()] ?? texts[BASE];

/** How many got and read each message. It may count hundreds of thousands of rows, so it runs beside the game. */
export function readBroadcastResults(db) {
  return db.prepare(`SELECT d.broadcast_id AS id, COUNT(*) AS delivered, COALESCE(SUM(m.read_at IS NOT NULL), 0) AS read
    FROM broadcast_deliveries d LEFT JOIN direct_messages m ON m.id = d.message_id GROUP BY d.broadcast_id`).all();
}

export function createBroadcasts({ db, json, readBody, requireAdmin, campaigns, notify = () => {}, now = Date.now }) {
  ensureBroadcasts(db);
  const at = () => new Date(now()).toISOString();
  const byId = (id) => db.prepare('SELECT * FROM broadcasts WHERE id = ?').get(Number(id)) ?? refuse(404, 'not found');
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor, action, JSON.stringify(detail));
  const settingsOf = db.prepare('SELECT json FROM user_settings WHERE user_id = ?');
  const senderOf = db.prepare('SELECT id, login, nick FROM users WHERE id = ? AND is_admin = 1 AND banned = 0 AND chat_muted = 0 AND deleted_at IS NULL');
  const addMessage = db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?,?,?)');
  const addDelivery = db.prepare('INSERT INTO broadcast_deliveries (broadcast_id, user_id, message_id) VALUES (?,?,?)');
  const delivered = db.prepare('SELECT COUNT(*) AS n FROM broadcast_deliveries WHERE broadcast_id = ?');
  const languageOf = (userId) => parsedOr(settingsOf.get(userId)?.json, {})?.values?.['ggpoker.language'];

  const inTransaction = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { if (db.isTransaction) db.exec('ROLLBACK'); throw error; }
  };
  function finish(row, status, actor) {
    db.prepare('UPDATE broadcasts SET status = ?, finished_at = ? WHERE id = ?').run(status, at(), row.id);
    audit(actor, status === 'sent' ? 'message_sent' : 'message_stopped', { id: row.id, title: row.title, delivered: Number(delivered.get(row.id).n) });
  }

  function open(row) {
    if (needsHistory(row) && !campaigns.isHistoryReady(row)) return; // Tried again at the next sweep.
    const { starts_at: startsAt, first_row: first, window_row: window } = campaigns.fix(row);
    db.prepare("UPDATE broadcasts SET status = 'sending', starts_at = ?, first_row = ?, window_row = ?, newest_user = (SELECT MAX(id) FROM users) WHERE id = ?").run(startsAt, first, window, row.id);
  }

  function step(row) {
    const sender = senderOf.get(row.sender_id);
    if (!sender) { inTransaction(() => finish(row, 'stopped', 'system')); return; } // Nobody sends in the name of someone who left or may not write.
    const texts = parsedOr(row.texts, {});
    const ids = campaigns.membersAfter(row, row.last_user, BATCH).filter((userId) => userId <= row.newest_user); // Not who joined since.
    const sent = inTransaction(() => {
      const messages = ids.filter((userId) => userId !== sender.id).map((userId) => {
        const messageId = Number(addMessage.run(sender.id, userId, textFor(texts, languageOf(userId))).lastInsertRowid);
        addDelivery.run(row.id, userId, messageId);
        return { userId, messageId };
      });
      if (ids.length) db.prepare('UPDATE broadcasts SET last_user = ? WHERE id = ?').run(ids.at(-1), row.id);
      if (ids.length < BATCH) finish(row, 'sent', sender.login);
      return messages;
    });
    for (const { userId, messageId } of sent) notify(userId, { type: 'dm', from_id: sender.id, nick: sender.nick, messageId });
  }

  /** Starts what is due and sends the next step of what is on its way. */
  function sweep() {
    for (const row of db.prepare("SELECT * FROM broadcasts WHERE status = 'scheduled' AND send_at <= ? ORDER BY id").all(at())) open(row);
    for (const row of db.prepare("SELECT * FROM broadcasts WHERE status = 'sending' ORDER BY id").all()) step(row);
  }

  function save(actor, body) {
    const previous = body.id ? byId(body.id) : null;
    if (previous && previous.status !== 'draft') refuse(409, 'This message was already sent or scheduled. Copy it to send it again.');
    const value = parseMessage(body);
    const fields = [value.title, value.texts, value.audience, value.audience_days, value.audience_players];
    if (previous) db.prepare('UPDATE broadcasts SET title = ?, texts = ?, audience = ?, audience_days = ?, audience_players = ? WHERE id = ?').run(...fields, previous.id);
    const id = previous?.id ?? Number(db.prepare('INSERT INTO broadcasts (title, texts, audience, audience_days, audience_players, created_by, created_at) VALUES (?,?,?,?,?,?,?)').run(...fields, actor.login, at()).lastInsertRowid);
    return { ok: true, id };
  }
  function remove(row) {
    if (row.status !== 'draft') refuse(409, 'Only a draft can be deleted.');
    db.prepare('DELETE FROM broadcasts WHERE id = ?').run(row.id);
    return { ok: true };
  }
  function send(actor, row, body) {
    if (row.status !== 'draft') refuse(409, 'This message was already sent or scheduled.');
    if (actor.chat_muted) refuse(403, 'Chat is muted for this account, so it cannot send messages.');
    let due;
    try { due = timeOf(body.send_at, 'time') ?? at(); } catch (error) { refuse(400, error.message); }
    if (Date.parse(due) > now() + MAX_AHEAD_DAYS * DAY_MS) refuse(400, `It can be sent at most ${MAX_AHEAD_DAYS} days ahead`);
    if (Date.parse(due) < now() - LATE_MS) refuse(400, 'This time has passed. Choose a later one, or leave it empty to send now.');
    if (Date.parse(due) < now()) due = at();
    inTransaction(() => {
      db.prepare("UPDATE broadcasts SET status = 'scheduled', send_at = ?, sender_id = ? WHERE id = ?").run(due, actor.id, row.id);
      audit(actor.login, 'send_message', { id: row.id, title: row.title, audience: row.audience, send_at: due });
    });
    return { ok: true };
  }
  function stop(actor, row) {
    if (row.status === 'scheduled') { // Nobody got it yet, so it can be changed and sent again.
      inTransaction(() => {
        db.prepare("UPDATE broadcasts SET status = 'draft', send_at = NULL, sender_id = NULL WHERE id = ?").run(row.id);
        audit(actor.login, 'message_unscheduled', { id: row.id, title: row.title });
      });
    } else if (row.status === 'sending') inTransaction(() => finish(row, 'stopped', actor.login));
    else refuse(409, 'This message is not on its way.');
    return { ok: true };
  }

  async function list() {
    const results = new Map((await readAside(db, 'broadcasts', {}, readBroadcastResults)).map(({ id, ...counts }) => [Number(id), { delivered: Number(counts.delivered), read: Number(counts.read) }]));
    return { messages: db.prepare(`SELECT * FROM broadcasts ORDER BY id DESC LIMIT ${MAX_LISTED}`).all().map((row) => ({
    id: row.id, title: row.title, texts: parsedOr(row.texts, {}), audience: row.audience, audience_days: row.audience_days, audience_players: row.audience_players,
    status: row.status, send_at: row.send_at, finished_at: row.finished_at, created_by: row.created_by, ...(results.get(Number(row.id)) ?? { delivered: 0, read: 0 }),
    })) };
  }
  function preview(body) {
    let audience;
    try { audience = parseAudience(body); } catch (error) { if (error.isInput) refuse(400, error.message); throw error; }
    if (needsHistory(audience) && !campaigns.isHistoryReady(audience)) refuse(503, 'The history of older hands is still being prepared. Try again in a few minutes.');
    return { players: campaigns.reach(audience) };
  }

  async function answer(req, res, pathname) {
    if (!requireAdmin(req, res)) return undefined;
    if (pathname === ADMIN && req.method === 'GET') return json(res, 200, await list());
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' });
    const body = await readBody(req);
    const actor = requireAdmin(req, res); // The role may have been taken away while the body arrived.
    if (!actor) return undefined;
    if (pathname === `${ADMIN}/preview`) return json(res, 200, preview(body));
    const [, id, action] = ACTION.exec(pathname) ?? [];
    if (action === 'send') { 
      const done = send(actor, byId(id), body);
      try { sweep(); } catch (error) { console.error('message sweep failed, will retry', error); } // It is scheduled, and goes out with the next sweep.
      return json(res, 200, done);
    }
    if (action === 'stop') return json(res, 200, stop(actor, byId(id)));
    return json(res, 200, body.delete ? remove(byId(body.id)) : save(actor, body));
  }

  async function handle(req, res, { pathname }) {
    if (pathname !== ADMIN && pathname !== `${ADMIN}/preview` && !ACTION.test(pathname)) return false;
    try { await answer(req, res, pathname); }
    catch (error) {
      if (!error.refusal) throw error;
      json(res, error.refusal.status, error.refusal.body);
    }
    return true;
  }
  return { handle, sweep };
}
