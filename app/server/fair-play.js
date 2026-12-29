// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Fair play: signals to look at, and cases that keep the evidence, the notes and the decision together.
 *
 *   GET  /api/admin/fair-play                     signals, appeals and cases
 *   POST /api/admin/fair-play/scan                look through the hands now
 *   POST /api/admin/fair-play/signals/<id>/clear  nothing wrong here; it returns only for later hands
 *   POST /api/admin/fair-play/cases               { title, players, signalId, reportId, handId }
 *   GET  /api/admin/fair-play/cases/<id>
 *   POST /api/admin/fair-play/cases/<id>/items    { kind: 'note'|'player'|'hand', ref, text }
 *   POST /api/admin/fair-play/cases/<id>/close    { decision, summary }
 *   POST /api/admin/fair-play/cases/<id>/reopen   { summary }
 *
 * Nothing here acts on a player by itself. Warnings and bans are given by a person (sanctions.js).
 */
import { readAside } from './database-files.js';
import { mayModerate } from './admin-staff.js';
import { readFairPlay } from './fair-play-read.js';

export const SCAN_EVERY_MS = 3_600_000;
export const FIRST_SCAN_MS = 5 * 60_000; // Soon after a start, or frequent releases would keep putting it off.
const BASE = '/api/admin/fair-play';
const ROUTE = /^\/api\/admin\/fair-play(?:\/(scan)|\/signals\/([1-9]\d{0,14})\/(clear)|\/cases(?:\/([1-9]\d{0,14})(?:\/(items|close|reopen))?)?)?$/;
export const DECISIONS = Object.freeze(['no_action', 'warned', 'banned', 'other']);
const TITLE = Object.freeze({ min: 3, max: 120 });
const NOTE = Object.freeze({ min: 1, max: 2000 });
const SUMMARY = Object.freeze({ min: 3, max: 1000 });
const MAX_PLAYERS = 20, MAX_ITEMS = 500, MAX_LISTED = 200;

const refuse = (status, error) => { throw Object.assign(new Error(error), { refusal: { status, body: { error } } }); };
const textIn = (value, { min, max }, name) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text.length >= min && text.length <= max ? text : refuse(400, `${name}: write ${min}-${max} characters`);
};

export function ensureFairPlay(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS fair_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
      created_by TEXT NOT NULL, created_at TEXT NOT NULL, closed_by TEXT, closed_at TEXT, decision TEXT, summary TEXT);
    CREATE TABLE IF NOT EXISTS fair_case_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT, case_id INTEGER NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('player','hand','report','signal','note')),
      ref TEXT NOT NULL DEFAULT '', text TEXT NOT NULL DEFAULT '', added_by TEXT NOT NULL, added_at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_fair_case_items ON fair_case_items(case_id, id);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fair_case_refs ON fair_case_items(case_id, kind, ref) WHERE kind <> 'note';
    CREATE TABLE IF NOT EXISTS fair_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, user_a INTEGER NOT NULL, user_b INTEGER NOT NULL DEFAULT 0, strength INTEGER NOT NULL,
      facts TEXT NOT NULL, first_at TEXT NOT NULL, last_at TEXT NOT NULL, last_hand INTEGER NOT NULL, up_to_hand INTEGER,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','cleared','case')), case_id INTEGER, decided_by TEXT, decided_at TEXT);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_fair_signals_open ON fair_signals(kind, user_a, user_b) WHERE status = 'open';`);
}

export function createFairPlay({ db, json, readBody, requireAdmin, sanctions, now = Date.now }) {
  const at = () => new Date(now()).toISOString();
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?,?,?)').run(actor.login, action, JSON.stringify(detail));
  const add = db.prepare('INSERT OR IGNORE INTO fair_case_items (case_id, kind, ref, text, added_by, added_at) VALUES (?,?,?,?,?,?)');
  let scanning = null, lastScan = null;

  function inTransaction(work) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = work(); db.exec('COMMIT'); return result; } catch (error) { db.exec('ROLLBACK'); throw error; }
  }

  function store({ signals, hands, lastHand }, startedAt) {
    inTransaction(() => {
      const save = db.prepare(`INSERT INTO fair_signals (kind, user_a, user_b, strength, facts, first_at, last_at, last_hand) VALUES (?,?,?,?,?,?,?,?)
        ON CONFLICT(kind, user_a, user_b) WHERE status = 'open' DO UPDATE SET strength = excluded.strength, facts = excluded.facts, last_at = excluded.last_at, last_hand = excluded.last_hand`);
      const stamp = at();
      // Someone may have handled a signal while the hands were read. It was found in the same hands, so it waits for the next scan.
      const isHandled = db.prepare('SELECT 1 FROM fair_signals WHERE kind = ? AND user_a = ? AND user_b = ? AND (up_to_hand >= ? OR decided_at >= ?)');
      for (const { kind, a, b, strength, facts } of signals) if (!isHandled.get(kind, a, b, lastHand, startedAt)) save.run(kind, a, b, strength, JSON.stringify(facts), stamp, stamp, lastHand);
      // What nobody looked at and is no longer true of the last days leaves the list.
      db.prepare("DELETE FROM fair_signals WHERE status = 'open' AND last_at < ?").run(stamp);
    });
    lastScan = { at: at(), hands };
  }
  /** One scan at a time; whoever asks meanwhile waits for the same one. */
  function scan() {
    scanning ??= (async () => { const startedAt = at(); store(await readAside(db, 'fairPlay', { now: now() }, readFairPlay), startedAt); })().finally(() => { scanning = null; });
    return scanning;
  }

  const names = (ids) => Object.fromEntries([...new Set(ids)].map((id) => [id, db.prepare('SELECT nick FROM users WHERE id = ?').get(id)?.nick ?? `#${id}`]));
  const signalOut = ({ facts, ...row }) => ({ ...row, facts: JSON.parse(facts) });
  // Staff may also play here: what concerns them or a colleague is an administrator's to see and decide.
  const mayHandle = (actor, ids) => Boolean(actor.is_admin) || ids.every((id) => mayModerate(actor, db.prepare('SELECT id, is_admin, staff_role FROM users WHERE id = ?').get(id) ?? { id }));
  const allow = (actor, ids) => { if (!mayHandle(actor, ids)) refuse(403, 'This concerns you or a colleague. Ask an administrator.'); };
  const allowHands = (actor, hands) => {
    if (!actor.is_admin && hands.some((ref) => db.prepare('SELECT 1 FROM hand_players p JOIN hands h ON h.id = p.hand_row WHERE h.hand_id = ? AND p.user_id = ?').get(ref, actor.id))) refuse(403, 'You played in this hand. Ask an administrator.');
  };
  const handsOfCase = (id) => db.prepare("SELECT ref FROM fair_case_items WHERE case_id = ? AND kind = 'hand'").all(id).map(({ ref }) => ref);
  const peopleOfSignal = ({ user_a: a, user_b: b }) => [a, b].filter(Boolean);
  const peopleOfReport = ({ reporter_id: from, target_id: about }) => [from, about].filter(Boolean);
  /** Everyone a case is about, also through its signals and reports. */
  const peopleOfCase = (id) => db.prepare("SELECT kind, ref FROM fair_case_items WHERE case_id = ? AND kind IN ('player','signal','report')").all(id).flatMap(({ kind, ref }) => {
    if (kind === 'player') return [Number(ref)];
    const row = db.prepare(`SELECT * FROM ${kind === 'signal' ? 'fair_signals' : 'reports'} WHERE id = ?`).get(Number(ref));
    return !row ? [] : kind === 'signal' ? peopleOfSignal(row) : peopleOfReport(row);
  });

  function overview(actor) {
    const signals = db.prepare(`SELECT * FROM fair_signals WHERE status = 'open' ORDER BY strength DESC, last_at DESC, id LIMIT ${MAX_LISTED}`).all().filter((row) => mayHandle(actor, peopleOfSignal(row))).map(signalOut);
    const cases = db.prepare(`SELECT c.*, (SELECT COUNT(*) FROM fair_case_items i WHERE i.case_id = c.id) AS items,
      (SELECT group_concat(i.ref) FROM fair_case_items i WHERE i.case_id = c.id AND i.kind = 'player') AS players
      FROM fair_cases c ORDER BY c.status = 'closed', c.id DESC LIMIT ${MAX_LISTED}`).all().filter((row) => actor.is_admin || mayHandle(actor, peopleOfCase(row.id))).map((row) => ({ ...row, players: row.players ? row.players.split(',').map(Number) : [] }));
    return { lastScan, signals, cases, appeals: actor.is_admin ? sanctions.appeals() : [], names: names([...signals.flatMap((s) => [s.user_a, s.user_b]), ...cases.flatMap((c) => c.players)].filter(Boolean)) };
  }

  const caseOf = (id) => db.prepare('SELECT * FROM fair_cases WHERE id = ?').get(id) ?? refuse(404, 'This case does not exist.');
  const openCase = (id) => { const found = caseOf(id); return found.status === 'open' ? found : refuse(409, 'This case is closed. Open it again first.'); };
  function details(id) {
    const found = caseOf(id);
    const items = db.prepare('SELECT * FROM fair_case_items WHERE case_id = ? ORDER BY id').all(id).map((item) => {
      if (item.kind === 'report') return { ...item, report: db.prepare('SELECT id, reporter_id, target_id, reason, detail, hand_id, status, created_at FROM reports WHERE id = ?').get(Number(item.ref)) ?? null };
      if (item.kind === 'signal') { const row = db.prepare('SELECT * FROM fair_signals WHERE id = ?').get(Number(item.ref)); return { ...item, signal: row ? signalOut(row) : null }; }
      return item;
    });
    const people = items.flatMap((item) => (item.kind === 'player' ? [Number(item.ref)] : item.report ? [item.report.reporter_id, item.report.target_id] : item.signal ? [item.signal.user_a, item.signal.user_b] : []));
    return { case: found, items, sanctions: sanctions.ofCase(id), names: names(people.filter(Boolean)) };
  }

  const player = (value) => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 && db.prepare('SELECT 1 FROM users WHERE id = ?').get(id) ? id : refuse(404, `There is no player #${String(value).slice(0, 20)}.`);
  };
  const hand = (value) => { const id = String(value ?? '').trim(); return db.prepare('SELECT 1 FROM hands WHERE hand_id = ?').get(id) ? id : refuse(404, 'This hand does not exist.'); };

  function create(actor, body) {
    const signal = body.signalId ? db.prepare('SELECT * FROM fair_signals WHERE id = ?').get(Number(body.signalId)) ?? refuse(404, 'This signal does not exist.') : null;
    if (signal && signal.status !== 'open') refuse(409, 'This signal was already handled.');
    const report = body.reportId ? db.prepare('SELECT * FROM reports WHERE id = ?').get(Number(body.reportId)) ?? refuse(404, 'This report does not exist.') : null;
    const already = report && db.prepare("SELECT case_id FROM fair_case_items WHERE kind = 'report' AND ref = ?").get(String(report.id));
    if (already) refuse(409, `This report is already in case #${already.case_id}.`);
    const title = textIn(body.title, TITLE, 'Title');
    if (body.players !== undefined && (!Array.isArray(body.players) || body.players.length > MAX_PLAYERS)) refuse(400, `A case can start with up to ${MAX_PLAYERS} players.`);
    const people = new Set([...(body.players ?? []).map(player), ...(signal ? [signal.user_a, signal.user_b].filter(Boolean) : []), ...(report ? [report.target_id] : [])]);
    if (!people.size) refuse(400, 'Name at least one player.');
    allow(actor, [...people, ...(report ? peopleOfReport(report) : [])]);
    const hands = [...(body.handId ? [hand(body.handId)] : []), ...(report?.hand_id ? [report.hand_id] : [])];
    allowHands(actor, hands);
    return inTransaction(() => {
      const id = Number(db.prepare('INSERT INTO fair_cases (title, created_by, created_at) VALUES (?,?,?)').run(title, actor.login, at()).lastInsertRowid);
      const put = (kind, ref) => add.run(id, kind, String(ref), '', actor.login, at());
      for (const person of people) put('player', person);
      if (signal) {
        put('signal', signal.id);
        db.prepare("UPDATE fair_signals SET status = 'case', case_id = ?, up_to_hand = last_hand, decided_by = ?, decided_at = ? WHERE id = ?").run(id, actor.login, at(), signal.id);
      }
      if (report) put('report', report.id);
      for (const ref of hands) put('hand', ref);
      audit(actor, 'open_case', { id, title, players: [...people] });
      return { ok: true, id };
    });
  }

  function addItem(actor, id, { kind, ref, text }) {
    openCase(id);
    allow(actor, [...peopleOfCase(id), ...(kind === 'player' ? [player(ref)] : [])]);
    allowHands(actor, [...handsOfCase(id), ...(kind === 'hand' ? [hand(ref)] : [])]);
    if (db.prepare('SELECT COUNT(*) AS n FROM fair_case_items WHERE case_id = ?').get(id).n >= MAX_ITEMS) refuse(409, 'This case is full. Open another one.');
    const item = kind === 'note' ? ['note', '', textIn(text, NOTE, 'Note')] : kind === 'player' ? ['player', String(player(ref)), ''] : kind === 'hand' ? ['hand', hand(ref), ''] : refuse(400, 'Add a note, a player or a hand.');
    if (!add.run(id, ...item, actor.login, at()).changes) refuse(409, 'This is already in the case.');
    audit(actor, 'add_to_case', { id, kind, ref: item[1] });
  }

  function close(actor, id, { decision, summary }) {
    const { title } = openCase(id);
    allow(actor, peopleOfCase(id));
    allowHands(actor, handsOfCase(id));
    if (!DECISIONS.includes(decision)) refuse(400, 'Choose what was decided.');
    const text = textIn(summary, SUMMARY, 'Summary');
    inTransaction(() => {
      db.prepare("UPDATE fair_cases SET status = 'closed', closed_by = ?, closed_at = ?, decision = ?, summary = ? WHERE id = ?").run(actor.login, at(), decision, text, id);
      // The players' reports in this case are answered by its decision.
      db.prepare(`UPDATE reports SET status = ?, resolved_at = datetime('now') WHERE status = 'open' AND id IN (SELECT CAST(ref AS INTEGER) FROM fair_case_items WHERE case_id = ? AND kind = 'report')`).run(decision === 'no_action' ? 'dismissed' : 'resolved', id);
      audit(actor, 'close_case', { id, title, decision, summary: text });
    });
  }

  function reopen(actor, id, { summary }) {
    const found = caseOf(id);
    if (found.status === 'open') refuse(409, 'This case is open.');
    allow(actor, peopleOfCase(id));
    const text = textIn(summary, SUMMARY, 'Reason');
    inTransaction(() => {
      add.run(id, 'note', '', `Opened again: ${text}. Before: ${found.decision}, ${found.summary}`, actor.login, at());
      db.prepare("UPDATE fair_cases SET status = 'open', closed_by = NULL, closed_at = NULL, decision = NULL, summary = NULL WHERE id = ?").run(id);
      audit(actor, 'reopen_case', { id, title: found.title, summary: text });
    });
  }

  function clear(actor, id) {
    const signal = db.prepare('SELECT * FROM fair_signals WHERE id = ?').get(id) ?? refuse(404, 'This signal does not exist.');
    if (signal.status !== 'open') refuse(409, 'This signal was already handled.');
    allow(actor, peopleOfSignal(signal));
    db.prepare("UPDATE fair_signals SET status = 'cleared', up_to_hand = last_hand, decided_by = ?, decided_at = ? WHERE id = ?").run(actor.login, at(), id);
    audit(actor, 'clear_signal', { signal: id, kind: signal.kind, userId: signal.user_a, ...(signal.user_b ? { targetId: signal.user_b } : {}) });
  }

  async function answer(req, res, url, [, isScan, signalId, , caseId, action]) {
    const reader = requireAdmin(req, res);
    if (!reader) return undefined;
    const isList = url.pathname === BASE, isOne = Boolean(caseId) && !action;
    if (req.method !== (isList || isOne ? 'GET' : 'POST')) return json(res, 405, { error: 'method not allowed' });
    if (isList) return json(res, 200, overview(reader));
    if (isOne) { caseOf(Number(caseId)); allow(reader, peopleOfCase(Number(caseId))); return json(res, 200, details(Number(caseId))); }
    const body = (await readBody(req)) ?? {};
    const actor = requireAdmin(req, res); // The role may have been taken away while the body arrived.
    if (!actor) return undefined;
    if (isScan) { await scan(); return json(res, 200, { ok: true }); }
    if (signalId) clear(actor, Number(signalId));
    else if (!caseId) return json(res, 200, create(actor, body));
    else ({ items: addItem, close, reopen })[action](actor, Number(caseId), body);
    return json(res, 200, { ok: true });
  }

  async function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    try { await answer(req, res, url, match); }
    catch (error) {
      if (!error.refusal) throw error;
      json(res, error.refusal.status, error.refusal.body);
    }
    return true;
  }
  return { handle, scan, store, mayUse: (actor, id) => mayHandle(actor, peopleOfCase(id)) };
}
