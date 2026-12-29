// Admin database restore, queued and applied on the next server start (no hot swap).
// POST /api/admin/restore takes the bytes of a SQLite file (optionally gzip), with the confirmation word in the
// x-confirm header. DELETE takes a queued restore back. A valid upload is staged as
// <DATA_DIR>/restore-pending.db. `applyPendingRestore` runs in db.js before the live
// database is opened: it keeps the current DB as ggpoker.db.pre-restore-<UTC stamp>
// and moves the pending file into place. The live DB is never touched by the request.
// This module must not import db.js: db.js imports it before the DB exists.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { checkDatabase } from './database-files.js';

export const ROUTE = '/api/admin/restore';
export const CONFIRM_WORD = 'RESTORE';
export const MAX_RESTORE_BYTES = 4 * 1024 ** 3;
export const PENDING_NAME = 'restore-pending.db';
export const DB_NAME = 'ggpoker.db';
export const REQUIRED_TABLES = Object.freeze(['users', 'hands', 'tables']);
const SQLITE_MAGIC = Buffer.from('SQLite format 3\0', 'latin1');
const SIDECARS = Object.freeze(['-wal', '-shm', '-journal']);

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** `YYYYMMDD-HHMMSS` in UTC. */
export function utcStamp(date = new Date()) {
  return `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}`
    + `-${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
}

export class RestoreError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

const removeWithSidecars = (file) => {
  for (const suffix of ['', ...SIDECARS]) fs.rmSync(file + suffix, { force: true });
};

/**
 * Open `file` and check it is a usable OpenPlayers database. Returns `{ ok: true }` or
 * `{ ok: false, reason }`. Never throws.
 */
export function checkDatabaseFile(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(SQLITE_MAGIC.length);
    try { fs.readSync(fd, head, 0, head.length, 0); } finally { fs.closeSync(fd); }
    if (!head.equals(SQLITE_MAGIC)) return { ok: false, reason: 'not a SQLite database' };
  } catch (err) {
    return { ok: false, reason: `unreadable: ${err.code || err.message}` };
  }
  let db = null;
  try {
    db = new DatabaseSync(file);
    const integrity = db.prepare('PRAGMA integrity_check').all().map((r) => Object.values(r)[0]);
    if (integrity.length !== 1 || integrity[0] !== 'ok') return { ok: false, reason: 'integrity check failed' };
    const names = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name));
    const missing = REQUIRED_TABLES.filter((t) => !names.has(t));
    if (missing.length) return { ok: false, reason: `missing tables: ${missing.join(', ')}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: `cannot open: ${err.message}` };
  } finally {
    try { db?.close(); } catch { /* already closed */ }
  }
}

/** Refuses to pass on more than `limit` bytes. */
function atMost(limit) {
  let size = 0;
  return new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      if (size > limit) done(new RestoreError(413, 'The backup is larger than the server can take.'));
      else done(null, chunk);
    },
  });
}

/** How large an upload may be: it is written three times, and the server must keep some room. */
async function uploadLimit(dir) {
  const { bavail, bsize } = await fsp.statfs(dir);
  return Math.min(MAX_RESTORE_BYTES, Math.floor((bavail * bsize) / 4));
}

/** Write the uploaded database, sent as it is or compressed with gzip, to `file`. */
async function receiveUpload(req, file) {
  const limit = atMost(await uploadLimit(path.dirname(file)));
  const target = fs.createWriteStream(file, { mode: 0o600 });
  // Stopping early must not close the connection, or the sender would never see why.
  const body = req.iterator({ destroyOnReturn: false });
  try {
    if (req.headers['content-encoding'] === 'gzip') await pipeline(body, createGunzip(), limit, target);
    else await pipeline(body, limit, target);
  } catch (err) {
    if (String(err?.code).startsWith('Z_')) throw new RestoreError(400, 'The upload is damaged.');
    throw err;
  }
}

/**
 * What `live` holds that `copy` does not: rows numbered after the last one in the copy.
 * @returns {{ accounts: number, hands: number, transactions: number, supportRequests: number, newestInCopy: string | null }}
 */
export function countNewer(live, copy) {
  const has = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
  const newer = (table) => {
    if (!has(live, table)) return 0;
    const last = has(copy, table) ? copy.prepare(`SELECT MAX(id) AS id FROM ${table}`).get().id ?? 0 : 0;
    return live.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE id > ?`).get(last).n;
  };
  const newest = has(copy, 'transactions') ? copy.prepare('SELECT created_at FROM transactions ORDER BY id DESC LIMIT 1').get()?.created_at ?? null : null;
  return { accounts: newer('users'), hands: newer('hands'), transactions: newer('transactions'), supportRequests: newer('support_requests'), newestInCopy: newest };
}

/** Validate a private copy of the upload or snapshot, then atomically stage it for restart. */
export async function stagePendingRestore({ dataDir, tempRoot = os.tmpdir(), snapshotPath, upload, stillAllowed = () => true }) {
  const dir = await fsp.mkdtemp(path.join(tempRoot, 'dangg-restore-'));
  const temp = path.join(dir, 'upload.db');
  try {
    if (snapshotPath) await fsp.copyFile(snapshotPath, temp, fs.constants.COPYFILE_EXCL);
    else await receiveUpload(upload, temp);
    const check = await checkDatabase(temp);
    if (!check.ok) throw new RestoreError(400, `Invalid backup: ${check.reason}`);
    const { size } = await fsp.stat(temp);
    if (!stillAllowed()) return null;
    const staging = path.join(dataDir, `.${PENDING_NAME}.${randomBytes(6).toString('hex')}.tmp`);
    try {
      await fsp.copyFile(temp, staging, fs.constants.COPYFILE_EXCL);
      if (!stillAllowed()) { await fsp.rm(staging, { force: true }); return null; }
      await fsp.rename(staging, path.join(dataDir, PENDING_NAME));
    } catch (err) {
      await fsp.rm(staging, { force: true });
      throw err;
    }
    return { size };
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

/**
 * Validate and stage an upload or a snapshot as the pending restore, then audit it. Shared by the upload route and
 * the snapshot restore so both take the same path. `source` prefixes the audit detail when set.
 * @returns {Promise<{ size: number } | null>} null when `stillAllowed` says no at the end; throws RestoreError when the bytes are not a usable DB
 */
export async function queueRestore({ db, dataDir, tempRoot, upload, stillAllowed = () => true, snapshotPath, actor, source = '', isPromised = () => false }) {
  // The file that was shown, approved or is being applied is the one that must be applied.
  const refuseIfPromised = () => { if (isPromised()) throw new RestoreError(409, 'A queued restore is about to be applied. Cancel that first.'); };
  refuseIfPromised();
  const staged = await stagePendingRestore({ dataDir, tempRoot, snapshotPath, upload, stillAllowed: () => { refuseIfPromised(); return stillAllowed(); } });
  if (!staged) return null;
  const { size } = staged;
  db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)')
    .run(actor, 'restore_queued', `${source ? `${source}; ` : ''}${size} bytes; applies on next restart`);
  return { size };
}

/**
 * @param {{ db: any, json: Function, requireAdmin: Function, dataDir: string, tempRoot?: string, isPromised?: () => boolean, log?: Function }} deps
 */
export function createAdminRestoreRoute({ db, json, requireAdmin, dataDir, tempRoot, isPromised, log = console.error }) {
  async function takeBack(res, admin) {
    try { await fsp.unlink(path.join(dataDir, PENDING_NAME)); } catch (err) {
      if (err.code === 'ENOENT') throw new RestoreError(409, 'No restore is queued.');
      throw err;
    }
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(admin.login, 'restore_cancelled', 'the queued file was removed');
    json(res, 200, { ok: true });
  }

  /** Handle /api/admin/restore. Returns false when the request is not for it. */
  return async function handle(req, res, url) {
    if (url.pathname !== ROUTE) return false;
    const admin = requireAdmin(req, res);
    if (!admin) return true;
    if (req.method !== 'POST' && req.method !== 'DELETE') { json(res, 405, { error: 'method not allowed' }); return true; }
    try {
      if (req.method === 'DELETE') { await takeBack(res, admin); return true; }
      if (req.headers['x-confirm'] !== CONFIRM_WORD) throw new RestoreError(400, `Type ${CONFIRM_WORD} to confirm`);
      // The role may have been taken away while the upload arrived; requireAdmin then answers itself.
      const queued = await queueRestore({ db, dataDir, tempRoot, isPromised, upload: req, stillAllowed: () => Boolean(requireAdmin(req, res)), actor: admin.login });
      if (queued) json(res, 200, { ok: true, requiresRestart: true });
    } catch (err) {
      if (!req.readableEnded) req.resume(); // An upload that nobody reads would reset the connection before the answer arrives.
      if (err instanceof RestoreError) { json(res, err.status, { error: err.message }); return true; }
      log('[admin-restore] restore upload failed:', err?.message || err);
      json(res, 500, { error: 'Restore failed' });
    }
    return true;
  };
}

/**
 * Startup step, run BEFORE the live DB is opened. When a valid pending restore exists,
 * keep the current DB (and its -wal/-shm) as `<db>.pre-restore-<stamp>` and move the
 * pending file into place. An invalid pending file is logged and left alone.
 * @returns {{ applied: false, reason?: string } | { applied: true, backupName: string | null }}
 */
export function applyPendingRestore({ dataDir, now = () => new Date(), log = console.error }) {
  const pending = path.join(dataDir, PENDING_NAME);
  if (!fs.existsSync(pending)) return { applied: false };
  const check = checkDatabaseFile(pending);
  // Opening the file may leave sidecars behind; the pending file itself is kept as-is.
  for (const suffix of SIDECARS) fs.rmSync(pending + suffix, { force: true });
  if (!check.ok) {
    log(`[restore] ignoring ${PENDING_NAME}: ${check.reason}; live database left untouched`);
    return { applied: false, reason: check.reason };
  }
  const live = path.join(dataDir, DB_NAME);
  let backupName = null;
  if (fs.existsSync(live)) {
    backupName = uniqueBackupName(dataDir, utcStamp(now()));
    fs.renameSync(live, path.join(dataDir, backupName));
    for (const suffix of ['-wal', '-shm']) {
      if (fs.existsSync(live + suffix)) fs.renameSync(live + suffix, path.join(dataDir, backupName + suffix));
    }
  }
  removeWithSidecars(live);
  fs.renameSync(pending, live);
  log(`[restore] applied ${PENDING_NAME}${backupName ? `; previous database kept as ${backupName}` : ''}`);
  return { applied: true, backupName };
}

function uniqueBackupName(dataDir, stamp) {
  const base = `${DB_NAME}.pre-restore-${stamp}`;
  if (!fs.existsSync(path.join(dataDir, base))) return base;
  for (let i = 1; ; i += 1) {
    const name = `${base}-${i}`;
    if (!fs.existsSync(path.join(dataDir, name))) return name;
  }
}
