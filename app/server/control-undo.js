// SPDX-License-Identifier: AGPL-3.0-only
/**
 * POST /api/admin/audit/<id>/undo: put back what one recorded change replaced.
 *
 * The audit row holds the old and new values, so nothing else is stored. An undo is refused when the
 * value has changed again since, it can happen once, and it is itself recorded. Actions that touch live
 * games, other people's money or sign-ins are not offered: those need a decision, not a button.
 */
import { BANNER_SLOTS } from './admin-content.js';
import { missionPromise } from './control-promises.js';

const ROUTE = /^\/api\/admin\/audit\/([1-9]\d*)\/undo$/;
const WALLETS = Object.freeze({ balance: 'USD', tickets: 'TICKET', gems: 'GEM' });
const PROFILE_FIELDS = Object.freeze(['nick', 'email', 'xp', 'vip_level', 'vip_points']);
const CONTENT = Object.freeze({
  save_banner: { table: 'banners', fields: ['slot', 'title', 'subtitle', 'image', 'link', 'enabled', 'sort'] },
  save_mission: { table: 'missions', fields: ['title', 'description', 'goal', 'reward', 'reward_kind', 'active', 'sort'] },
});
const CHANGED_SINCE = 'This has changed again since. Undoing it now would overwrite the newer change.';

const refuse = (status, error, code) => { throw Object.assign(new Error(error), { refusal: { status, body: { error, ...(code ? { code } : {}) } } }); };
const parsed = (detail) => { try { const value = JSON.parse(detail); return value && typeof value === 'object' ? value : null; } catch { return null; } };
const hasOldValues = (changes) => {
  const entries = Object.values(changes ?? {});
  return entries.length > 0 && entries.every((change) => change && change.from !== null && change.from !== undefined);
};

/** What undoing this row would do, or null when it cannot be undone. */
export function undoPlan({ action, detail }) {
  const text = String(detail ?? '');
  if (action === 'credit') {
    const match = /^user (\d+) (-?\d+): /.exec(text);
    return match && { kind: 'credit', userId: Number(match[1]), amount: -Number(match[2]) };
  }
  if (action === 'jackpot_adjust') {
    const match = /^(-?\d+): /.exec(text);
    return match && { kind: 'jackpot', amount: -Number(match[1]) };
  }
  if (action === 'mute' || action === 'unmute' || action === 'ban') {
    const match = /^user (\d+) \(changed\)(: |$)/.exec(text); // Repeated ones changed nothing, and older rows do not say.
    const column = action === 'ban' ? 'banned' : 'chat_muted';
    return match && { kind: 'flag', userId: Number(match[1]), column, now: action === 'unmute' ? 0 : 1, group: action === 'ban' ? ['ban', 'unban'] : ['mute', 'unmute'] };
  }
  const value = parsed(text);
  if (action === 'settings') return hasOldValues(value) ? { kind: 'settings', changes: value } : null;
  if (!value || !hasOldValues(value.changes)) return null;
  const names = Object.keys(value.changes);
  if (action === 'set' && names.every((name) => name in WALLETS || PROFILE_FIELDS.includes(name))) return { kind: 'player', userId: value.userId, changes: value.changes };
  const content = Object.hasOwn(CONTENT, action) ? CONTENT[action] : null;
  if (content && names.every((name) => content.fields.includes(name)) && (!value.changes.slot || BANNER_SLOTS.includes(value.changes.slot.from))) {
    return { kind: 'content', table: content.table, id: value.id, changes: value.changes };
  }
  return null;
}

/** Whether this row only tells what happened before a restore: its change is not in this database. */
const wasPutBack = (db, id) => Boolean(db.prepare('SELECT 1 FROM audit_put_back WHERE audit_id = ?').get(id));

/** Ids of the given rows that were already undone. */
export function undoneAmong(db, ids) {
  if (!ids.length) return new Set();
  // An undo from before a restore is not in effect any more.
  const rows = db.prepare("SELECT detail FROM audit_log WHERE action = 'undo' AND id > ? AND id NOT IN (SELECT audit_id FROM audit_put_back)").all(Math.min(...ids));
  return new Set(rows.map((row) => parsed(row.detail)?.of).filter((id) => ids.includes(id)));
}

/** Audit rows as the console shows them: each says whether it can be undone. */
export function withUndo(db, rows) {
  const possible = rows.filter((row) => undoPlan(row) && !wasPutBack(db, row.id)).map((row) => row.id);
  const undone = undoneAmong(db, possible);
  return rows.map((row) => ({ ...row, undo: undone.has(row.id) ? 'done' : possible.includes(row.id) ? 'possible' : null }));
}

export function createUndoRoute({ db, json, requireAdmin, addTransaction, settings, issue, isConfirmed }) {
  const audit = db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)');

  function limited(req, actor, amounts) {
    const refusal = issue.check(actor, amounts, { confirmed: isConfirmed(req) });
    if (refusal) refuse(refusal.status, refusal.body.error, refusal.body.code);
    issue.record(actor, amounts, 'undo');
  }
  function player(id) {
    const user = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(id);
    return user ?? refuse(404, 'This player no longer exists.');
  }
  function writeBack(table, id, changes) {
    const current = db.prepare(`SELECT * FROM ${table} WHERE id = ?`).get(id) ?? refuse(404, 'This no longer exists.');
    // Table and column names come from the fixed lists above, never from the request.
    for (const [field, change] of Object.entries(changes)) {
      if (current[field] !== change.to) refuse(409, CHANGED_SINCE);
      db.prepare(`UPDATE ${table} SET ${field} = ? WHERE id = ?`).run(change.from, id);
    }
  }
  function move(req, actor, userId, moves, of) {
    const user = player(userId);
    for (const { field, amount } of moves) if (Number(user[field]) + amount < 0) refuse(409, 'The player no longer has enough to take this back.');
    limited(req, actor, moves.map(({ field, amount }) => ({ currency: WALLETS[field], amount })));
    for (const { field, amount } of moves) addTransaction(userId, 'admin', amount, `Undo of admin change ${of} by ${actor.login}`, WALLETS[field]);
  }

  const APPLY = {
    credit: (req, actor, plan, of) => move(req, actor, plan.userId, [{ field: 'balance', amount: plan.amount }], of),
    jackpot(req, actor, plan) {
      if (settings.jackpot() + plan.amount < 0) refuse(409, 'The jackpot is now too small to take this back.');
      limited(req, actor, [{ currency: 'USD', amount: plan.amount }]);
      settings.setJackpot(settings.jackpot() + plan.amount);
    },
    flag(req, actor, plan, of) {
      const isReplaced = db.prepare(`SELECT 1 FROM audit_log WHERE id > ? AND action IN (?, ?) AND (detail = ? OR detail LIKE ? OR detail LIKE ?)
        AND id NOT IN (SELECT audit_id FROM audit_put_back) LIMIT 1`)
        .get(of, ...plan.group, `user ${plan.userId}`, `user ${plan.userId}:%`, `user ${plan.userId} (%`);
      if (isReplaced) refuse(409, CHANGED_SINCE);
      if (Number(player(plan.userId)[plan.column] ?? 0) !== plan.now) refuse(409, CHANGED_SINCE);
      db.prepare(`UPDATE users SET ${plan.column} = ? WHERE id = ?`).run(plan.now ? 0 : 1, plan.userId);
    },
    settings(req, actor, plan) {
      const current = settings.read();
      const values = Object.fromEntries(Object.entries(plan.changes).map(([key, change]) => [key, change.from]));
      if (Object.entries(plan.changes).some(([key, change]) => current[key] !== change.to)) refuse(409, CHANGED_SINCE);
      if (settings.errors(values).length) refuse(409, 'The old value is no longer allowed.');
      const refusal = settings.save(actor, values, isConfirmed(req));
      if (refusal) refuse(refusal.status, refusal.body.error, refusal.body.code);
    },
    player(req, actor, plan, of) {
      const entries = Object.entries(plan.changes);
      player(plan.userId);
      writeBack('users', plan.userId, Object.fromEntries(entries.filter(([field]) => !(field in WALLETS))));
      // Play goes on, so a wallet takes the difference back instead of its old value.
      move(req, actor, plan.userId, entries.filter(([field]) => field in WALLETS).map(([field, change]) => ({ field, amount: change.from - change.to })), of);
    },
    content(req, actor, plan) {
      const read = () => db.prepare(`SELECT * FROM ${plan.table} WHERE id = ?`).get(plan.id);
      const before = read();
      writeBack(plan.table, plan.id, plan.changes);
      if (plan.table === 'missions') limited(req, actor, missionPromise(db, before, read()));
    },
  };

  return function handle(req, res, url) {
    const match = ROUTE.exec(url.pathname);
    if (!match) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
    const id = Number(match[1]);
    db.exec('BEGIN IMMEDIATE');
    try {
      const row = db.prepare('SELECT * FROM audit_log WHERE id = ?').get(id) ?? refuse(404, 'not found');
      if (wasPutBack(db, id)) refuse(409, 'This happened before a backup was restored, so there is nothing to undo.');
      const plan = undoPlan(row) ?? refuse(400, 'This change cannot be undone from here.');
      if (undoneAmong(db, [id]).has(id)) refuse(409, 'This was already undone.');
      APPLY[plan.kind](req, actor, plan, id);
      audit.run(actor.login, 'undo', JSON.stringify({ of: id, action: row.action, detail: row.detail }));
      db.exec('COMMIT');
      json(res, 200, { ok: true });
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      if (!error.refusal) throw error;
      json(res, error.refusal.status, error.refusal.body);
    }
    return true;
  };
}
