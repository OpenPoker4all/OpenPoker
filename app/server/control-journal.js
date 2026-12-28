// SPDX-License-Identifier: AGPL-3.0-only
/**
 * A second copy of the audit log, in a file beside the database.
 *
 * Restoring a backup replaces the database and with it everything recorded since the backup. This file
 * is not replaced: on the next start the missing rows are put back. Each line carries the hash of the
 * line before it, so an edited or removed line is found by `verify`. The chain shows accidents and
 * partial edits; someone who controls the server could still rewrite the whole file.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import readline from 'node:readline';

export const JOURNAL_NAME = 'admin-history.jsonl';
const FIRST_HASH = '0'.repeat(64);
const BATCH = 1000;
const MAX_PROBLEMS = 20;
const RETRY_START_MS = 60_000;

const contentOf = (row) => ({ id: row.id, at: row.created_at, actor: row.actor, action: row.action, detail: row.detail });
const hashOf = (content, prev) => createHash('sha256').update(JSON.stringify([content.id, content.at, content.actor, content.action, content.detail, prev])).digest('hex');
const isSame = (line, row) => Boolean(row) && line.at === row.created_at && line.actor === row.actor && line.action === row.action && line.detail === row.detail;

function parseLine(text) {
  try { const line = JSON.parse(text); return line && typeof line === 'object' ? line : null; } catch { return null; }
}

/** Follows the chain line by line. `latest` holds the newest intact line of each audit row. */
function createReader() {
  const state = { count: 0, head: FIRST_HASH, latest: new Map(), problems: [] };
  const problem = (text) => { if (state.problems.length < MAX_PROBLEMS) state.problems.push(text); };
  return {
    state,
    problem,
    read(text) {
      if (!text) return;
      state.count += 1;
      const line = parseLine(text);
      if (!line || line.hash !== hashOf(line, line.prev)) { problem(`Line ${state.count} was changed`); return; }
      if (line.prev !== state.head) problem(`Lines are missing before line ${state.count}`);
      state.head = line.hash;
      state.latest.set(line.id, line);
    },
  };
}

export function createJournal({ db, file, log = console.error, now = Date.now }) {
  const newer = db.prepare('SELECT id, actor, action, detail, created_at FROM audit_log WHERE id > ? ORDER BY id LIMIT ?');
  const byId = db.prepare('SELECT id, actor, action, detail, created_at FROM audit_log WHERE id = ?');
  db.exec('CREATE TABLE IF NOT EXISTS audit_put_back (audit_id INTEGER PRIMARY KEY)');
  let head = FIRST_HASH, lastId = 0, count = 0, size = 0, failure = null, started = false;
  let isAfterRestore = false, lastTry = 0;

  function failed(error) {
    if (!failure) log('admin history file could not be written', error.message);
    failure = error.message;
  }

  function append(rows) {
    if (!rows.length) return;
    let prev = head;
    const text = rows.map((row) => {
      const content = contentOf(row);
      const hash = hashOf(content, prev);
      const line = JSON.stringify({ ...content, prev, hash });
      prev = hash;
      return `${line}\n`;
    }).join('');
    try { fs.appendFileSync(file, text, { mode: 0o600 }); } catch (error) {
      try { fs.truncateSync(file, size); } catch { /* the half-written end is dropped on the next start */ }
      throw error;
    }
    head = prev; count += rows.length; size += Buffer.byteLength(text);
  }

  /** Copy new audit rows to the file. A full disk must not stop an admin or the games, so it is reported instead. */
  function seal() {
    if (!started) { if (now() - lastTry >= RETRY_START_MS) start(); return; }
    try {
      for (let rows = newer.all(lastId, BATCH); rows.length; rows = newer.all(lastId, BATCH)) {
        append(rows);
        lastId = rows.at(-1).id;
      }
      failure = null;
    } catch (error) { failed(error); }
  }

  /** The file up to its last complete line; a line cut short by a crash is removed. */
  function load() {
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const whole = text.slice(0, text.lastIndexOf('\n') + 1);
    if (whole.length !== text.length) fs.truncateSync(file, Buffer.byteLength(whole));
    const reader = createReader();
    for (const line of whole.split('\n')) reader.read(line);
    size = Buffer.byteLength(whole);
    return reader.state;
  }

  /**
   * Put back rows the file has and the database lost. Their own number is used when it is free; after a
   * restore it may belong to a newer row, and then they get a new number and keep their date. They are
   * marked, because the change they describe is not in this database: undoing it would be wrong.
   */
  function putBack(lines, restored) {
    const newest = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM audit_log').get().id);
    const isRewound = restored || [...lines.keys()].some((id) => id > newest);
    const lost = [...lines.values()].filter((line) => { const row = byId.get(line.id); return row ? isRewound && !isSame(line, row) : true; });
    if (!lost.length) return 0;
    const same = db.prepare('INSERT INTO audit_log (id,actor,action,detail,created_at) VALUES (?,?,?,?,?)');
    const renumbered = db.prepare('INSERT INTO audit_log (actor,action,detail,created_at) VALUES (?,?,?,?)');
    db.exec('BEGIN IMMEDIATE');
    try {
      const mark = db.prepare('INSERT OR IGNORE INTO audit_put_back (audit_id) VALUES (?)');
      for (const line of lost.filter(({ id }) => !byId.get(id))) mark.run(same.run(line.id, line.actor, line.action, line.detail, line.at).lastInsertRowid);
      for (const line of lost.filter((item) => !isSame(item, byId.get(item.id)))) mark.run(renumbered.run(line.actor, line.action, line.detail, line.at).lastInsertRowid);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run('system', 'history_put_back', `${lost.length} records the database had lost`);
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
    return lost.length;
  }

  /**
   * Call once at start, before requests are served. Returns how many lost rows were put back. When the
   * file cannot be read or written the server still starts, and this is tried again later.
   */
  function start({ restored = false } = {}) {
    isAfterRestore ||= restored;
    lastTry = now();
    try { const lost = open(isAfterRestore); failure = null; return lost; } catch (error) { failed(error); return 0; }
  }

  function open(restored) {
    const read = load();
    head = read.head; count = read.count;
    const putBackCount = putBack(read.latest, restored);
    // Rows the file does not have as they are now: new ones, and ones a restore gave a used number.
    const isRestored = restored || putBackCount > 0;
    const unwritten = [];
    for (let after = 0, rows = newer.all(after, BATCH); rows.length; rows = newer.all(after, BATCH)) {
      unwritten.push(...rows.filter((row) => { const line = read.latest.get(row.id); return line ? isRestored && !isSame(line, row) : true; }));
      after = rows.at(-1).id;
    }
    lastId = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM audit_log').get().id);
    append(unwritten);
    started = true;
    return putBackCount;
  }

  /** Reads the whole file again and compares it with the database, without holding up the games. */
  async function verify() {
    seal();
    const upTo = size, expected = count; // More may be written while this reads.
    const reader = createReader();
    if (upTo) {
      const lines = readline.createInterface({ input: fs.createReadStream(file, { end: upTo - 1 }), crlfDelay: Infinity });
      for await (const line of lines) reader.read(line);
    }
    let checked = 0;
    for (const line of reader.state.latest.values()) {
      if (!isSame(line, byId.get(line.id))) reader.problem(`Record ${line.id} differs from the history file`);
      if (++checked % BATCH === 0) await new Promise(setImmediate);
    }
    if (reader.state.count < expected) reader.problem('Lines are missing from the end of the file');
    return { ok: reader.state.problems.length === 0, records: reader.state.count, problems: reader.state.problems, checkedAt: new Date().toISOString() };
  }

  return { start, seal, verify, status: () => ({ records: count, head, writing: started && !failure }) };
}
