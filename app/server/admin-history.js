// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the admin audit log must hold to be useful later: the old and new value of every change,
 * a row for every look at private data, and rows that cannot be edited or removed afterwards.
 */

export const TABLE_FIELDS = Object.freeze(['name', 'game', 'category', 'sb', 'bb', 'ante', 'min_buyin', 'max_buyin', 'seats', 'speed', 'featured', 'enabled', 'action_seconds']);
export const TOURNAMENT_FIELDS = Object.freeze(['name', 'game', 'format', 'mode', 'status', 'buyin', 'fee', 'gtd', 'bounty', 'start_at', 'max_players', 'starting_stack',
  'blind_speed', 'late_reg', 'table_size', 'reentry_max', 'rebuy_max', 'rebuy_until_level', 'addon_chips', 'addon_fee', 'break_every_min', 'break_len_min',
  'target_tournament_id', 'play_money', 'enabled']);
const READ_WINDOW_MS = 10 * 60 * 1000;
const MAX_REMEMBERED_READS = 5000;

/** Refuse edits and deletions of audit rows, also from a mistaken query inside the app itself. */
export function protectAuditLog(db) {
  db.exec(`CREATE TRIGGER IF NOT EXISTS audit_log_no_update BEFORE UPDATE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'Audit rows cannot be changed'); END;
    CREATE TRIGGER IF NOT EXISTS audit_log_no_delete BEFORE DELETE ON audit_log
    BEGIN SELECT RAISE(ABORT, 'Audit rows cannot be deleted'); END;`);
}

/** `{ field: { from, to } }` for every listed field that differs. A missing value is recorded as null. */
export function changedFields(before, after, fields) {
  return Object.fromEntries(fields
    .map((field) => [field, { from: before?.[field] ?? null, to: after?.[field] ?? null }])
    .filter(([, change]) => change.from !== change.to));
}

/**
 * Records who looked at private data. The same person opening the same record again within ten
 * minutes adds no row, because the console reloads a page after each action. Exports always do.
 */
export function createReadLog(db, { now = Date.now, windowMs = READ_WINDOW_MS } = {}) {
  let seen = new Map();
  const insert = db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)');
  return {
    viewed(actor, action, target) {
      const at = now();
      const key = `${actor.id}\n${action}\n${target}`;
      if (at - (seen.get(key) ?? -Infinity) < windowMs) return;
      if (seen.size >= MAX_REMEMBERED_READS) seen = new Map([...seen].filter(([, time]) => at - time < windowMs));
      if (seen.size >= MAX_REMEMBERED_READS) seen = new Map();
      insert.run(actor.login, action, String(target));
      seen.set(key, at);
    },
    exported(actor, what) { insert.run(actor.login, 'export', String(what)); },
  };
}
