// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Releases and backups of the game host, for the admin.
 *
 *   GET  /api/admin/host                    what the host reported, and what is waiting
 *   GET  /api/admin/host/restore-preview    what the queued restore would lose
 *   POST /api/admin/host/backup             back up now
 *   POST /api/admin/host/restore-test       start the site on a copy, without a network
 *   POST /api/admin/host/rollback           go back one release       (waits; reason needed)
 *   POST /api/admin/host/apply-restore      restart on the queued file (waits; reason needed)
 *   POST /api/admin/host/start | /cancel    another administrator starts it now | anyone stops it
 *
 * The game never controls its host. It leaves one small file in <DATA_DIR>/host, and
 * deploy/host_helper.py, which runs outside the container, decides whether to carry it out.
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { PENDING_NAME } from './admin-restore.js';
import { compareDatabases } from './database-files.js';

export const HOST_DIR = 'host';
export const WAIT_MS = 10 * 60_000;
const ROUTE = /^\/api\/admin\/host(?:\/([a-z-]+))?$/;
const STATE_MAX_BYTES = 1_000_000;
const SILENT_AFTER_MS = 5 * 60_000; // The helper reports every minute.
const BUSY_MAX_MS = 90 * 60_000; // While it works on something long, it reports nothing.
const PICKUP_MS = 10 * 60_000; // The helper refuses a request older than this.
const LATE_MS = 60 * 60_000;
const TICK_MS = 5000;
const REASON = { min: 5, max: 200 };
const SHA = /^[0-9a-f]{40}$/;
const AT_ONCE = Object.freeze({ backup: 'backup_now', 'restore-test': 'test_restore' });
const AFTER_WAITING = Object.freeze({ rollback: 'rollback', 'apply-restore': 'apply_restore' });

class HostRefusal extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function readJson(file) {
  try {
    if (fs.statSync(file).size > STATE_MAX_BYTES) return null;
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; } // Absent, or not ours: the page says that the host is not reporting.
}

/** @param {{ db: any, dataDir: string, releases?: () => object[], now?: () => number, restored?: boolean, waitMs?: number }} deps */
export function createHostRequests({ db, dataDir, releases = () => [], now = Date.now, restored = false, waitMs = WAIT_MS }) {
  const dir = path.join(dataDir, HOST_DIR);
  const files = { state: path.join(dir, 'state.json'), request: path.join(dir, 'request.json'), waiting: path.join(dir, 'waiting.json') };
  const pendingFile = path.join(dataDir, PENDING_NAME);
  const audit = (actor, action, detail) => db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(actor, action, detail);
  let recorded = null; // The last answered request whose result is in the history.

  function write(file, value) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(value), { mode: 0o600 });
    fs.renameSync(`${file}.tmp`, file);
  }
  const state = () => { const value = readJson(files.state); return value?.version === 1 ? value : null; };
  const isBusy = (value) => Boolean(value?.busySince) && now() - Date.parse(value.busySince) < BUSY_MAX_MS;
  const isReporting = (value) => Boolean(value) && (isBusy(value) || Math.abs(now() - Date.parse(value.at)) < SILENT_AFTER_MS);
  const waiting = () => readJson(files.waiting);
  const stopWaiting = () => fs.rmSync(files.waiting, { force: true });
  function pendingRestore() {
    try { const stat = fs.statSync(pendingFile); return { size: stat.size, queuedAt: stat.mtime.toISOString() }; } catch { return null; }
  }
  /** The request the host has not finished yet, if any. */
  function open(value) {
    const sent = readJson(files.request);
    if (!sent) return null;
    if (value?.request?.id === sent.id) return value.request.status === 'running' && isReporting(value) ? value.request : null; // A helper that stopped is not working on it.
    return now() - Date.parse(sent.at) < PICKUP_MS ? { id: sent.id, action: sent.action, status: 'sent' } : null;
  }

  function summary() {
    const value = state();
    return { reporting: isReporting(value), state: value, health: releases(), waiting: waiting(), open: open(value), pendingRestore: pendingRestore(), waitMinutes: waitMs / 60_000 };
  }

  function requireFree() {
    const value = state();
    if (!isReporting(value)) throw new HostRefusal(503, 'The server\'s helper is not reporting, so nothing would be carried out.');
    if (waiting()) throw new HostRefusal(409, 'Something is already waiting to start. Cancel it first.');
    if (open(value) || isBusy(value)) throw new HostRefusal(409, 'The server is still busy. Try again when it has finished.');
    return value;
  }
  function send(request) {
    write(files.request, { ...request, at: new Date(now()).toISOString() });
    return { id: request.id, action: request.action };
  }

  function askNow(actor, action) {
    requireFree();
    audit(actor.login, 'host_request', action);
    return send({ id: randomBytes(16).toString('hex'), action, actor: actor.login });
  }

  function askLater(actor, action, body) {
    const value = requireFree();
    const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
    if (reason.length < REASON.min || reason.length > REASON.max) throw new HostRefusal(400, `Give a reason of ${REASON.min} to ${REASON.max} characters.`);
    const detail = { reason };
    if (action === 'rollback') {
      if (!SHA.test(value.previous ?? '') || !SHA.test(value.running ?? '')) throw new HostRefusal(409, 'There is no earlier release to go back to.');
      if (body.target !== value.previous || body.current !== value.running) throw new HostRefusal(409, 'The releases have changed since this page was loaded. Load it again.');
      Object.assign(detail, { target: value.previous, current: value.running });
    } else {
      const pending = pendingRestore();
      if (!pending) throw new HostRefusal(409, 'No restore is queued.');
      if (body.queuedAt !== pending.queuedAt) throw new HostRefusal(409, 'Another file was queued since this page was loaded. Load it again.');
      detail.queuedAt = pending.queuedAt;
    }
    const item = { id: randomBytes(16).toString('hex'), action, actor: actor.login, actorId: actor.id, ...detail, startsAt: new Date(now() + waitMs).toISOString() };
    audit(actor.login, 'host_request', `${action}${detail.target ? ` to ${detail.target.slice(0, 12)}` : ''}; starts ${item.startsAt}; ${reason}`);
    write(files.waiting, item);
    return { id: item.id, action, startsAt: item.startsAt };
  }

  function start(item) {
    stopWaiting(); // First: a request that could not be written is asked again, never sent twice.
    if (item.action === 'apply_restore' && item.queuedAt !== pendingRestore()?.queuedAt) {
      audit('system', 'host_cancelled', 'apply_restore: the queued file changed or is gone');
      return null;
    }
    return send({ id: item.id, action: item.action, actor: item.actor, target: item.target, current: item.current });
  }
  function waitingItem(body) {
    const item = waiting();
    if (!item || item.id !== body?.id) throw new HostRefusal(409, 'This is no longer waiting.');
    return item;
  }
  function startNow(actor, body) {
    const item = waitingItem(body);
    const value = state();
    if (!isReporting(value) || isBusy(value)) throw new HostRefusal(409, 'The server is busy or not reporting. It starts by itself when the server is free.');
    if (item.actorId === actor.id) throw new HostRefusal(403, 'Another administrator can start it now. Otherwise it starts by itself.');
    audit(actor.login, 'host_approved', `${item.action} asked by ${item.actor}`);
    return start(item);
  }
  function cancel(actor, body) {
    const item = waitingItem(body);
    stopWaiting();
    audit(actor.login, 'host_cancelled', `${item.action} asked by ${item.actor}`);
    return { cancelled: item.id };
  }

  /** Start what has waited long enough, and write each result into the history once. */
  function tick() {
    const item = waiting();
    if (item && !(Date.parse(item.startsAt) > now())) {
      const value = state();
      if (isReporting(value) && !isBusy(value)) start(item);
      else if (now() - Date.parse(item.startsAt) > LATE_MS) { // Nobody expects it any more.
        stopWaiting();
        audit('system', 'host_cancelled', `${item.action} asked by ${item.actor}: the server did not become free in time`);
      }
    }
    const answer = state()?.request;
    if (!answer || answer.status === 'running' || answer.id === recorded) return;
    const label = `${answer.id} `;
    if (!db.prepare("SELECT 1 FROM audit_log WHERE action = 'host_result' AND substr(detail, 1, ?) = ?").get(label.length, label)) {
      audit('system', 'host_result', `${label}${answer.action} ${answer.status}: ${answer.message}`.slice(0, 500));
    }
    recorded = answer.id;
  }

  // The restart that applied the file was the one being waited for, or came before it.
  if (restored && waiting()?.action === 'apply_restore') stopWaiting();

  const preview = async () => {
    if (!pendingRestore()) throw new HostRefusal(409, 'No restore is queued.');
    return compareDatabases(db, pendingFile);
  };
  /** Whether the queued file is about to be applied, so that nobody may put another in its place. */
  const isRestorePromised = () => waiting()?.action === 'apply_restore' || open(state())?.action === 'apply_restore';
  return { isRestorePromised, summary, askNow, askLater, startNow, cancel, tick, preview };
}

/** Handles /api/admin/host. Resolves to false when the request is not for it. */
export function createHostRoutes({ host, json, requireAdmin, readBody, log = console.error }) {
  const timer = setInterval(() => { try { host.tick(); } catch (err) { log('[admin-host]', err?.message || err); } }, TICK_MS);
  timer.unref();

  async function answer(req, actor, name) {
    if (req.method === 'GET' && !name) return host.summary();
    if (req.method === 'GET' && name === 'restore-preview') return host.preview();
    if (req.method !== 'POST' || !name) throw new HostRefusal(405, 'method not allowed');
    if (Object.hasOwn(AT_ONCE, name)) return host.askNow(actor, AT_ONCE[name]);
    const body = await readBody(req);
    if (Object.hasOwn(AFTER_WAITING, name)) return host.askLater(actor, AFTER_WAITING[name], body);
    if (name === 'start') return host.startNow(actor, body);
    if (name === 'cancel') return host.cancel(actor, body);
    throw new HostRefusal(404, 'Not found');
  }
  return async function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;
    try { json(res, 200, await answer(req, actor, match[1])); } catch (err) {
      if (err instanceof HostRefusal) { json(res, err.status, { error: err.message }); return true; }
      log('[admin-host] request failed:', err?.message || err);
      json(res, 500, { error: 'The request could not be handled.' });
    }
    return true;
  };
}
