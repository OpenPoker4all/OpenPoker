// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Which player, table, event or setting each audit row is about.
 *
 * An audit row is one line of text whose shape depends on the action. This keeps a small index beside
 * the log, so everything that ever happened to one thing is found without reading the whole log. The
 * index holds nothing of its own: it can be dropped and is built again.
 */

/** Raise this when targetsOf() learns something new: the index is then built again. */
const PARSER_VERSION = 2;
const STEP_ROWS = 2000;
/** Rows one request may read before it answers: the games run on this thread too. */
const REQUEST_STEPS = 5;
export const SETTINGS_TARGET = 'platform';

const PLAYER_KEYS = ['userId', 'user_id', 'targetId', 'targetUserId', 'creatorId', 'organizerId', 'organizer_id', 'memberUserId'];
const TABLE_KEYS = ['tableId', 'table_id', 'oldTableId', 'newTableId'];
const TOURNAMENT_KEYS = ['tournamentId', 'tournament_id', 'targetTournamentId', 'source_tournament_id', 'target_tournament_id', 'final_id'];
const ORDER_KEYS = ['orderId', 'order_id'];
/** Actions whose detail starts with (or is only) the id of one thing. */
const ID_FIRST = Object.freeze({
  close_table: 'table', host_table: 'table', host_spin_table: 'table', delete_host_table: 'table', table_mute: 'table', table_unmute: 'table',
  save_table: 'table', delete_table: 'table', save_mission: 'mission', delete_mission: 'mission', reset_mission: 'mission', save_banner: 'banner', delete_banner: 'banner',
  save_campaign: 'campaign', delete_campaign: 'campaign', start_campaign: 'campaign', extend_campaign: 'campaign', end_campaign: 'campaign',
  organizer_event_recovery_required: 'tournament',
});
/** Only these begin with "user <id>": elsewhere the text starts with a name or message that could imitate it. */
const USER_FIRST = /^(credit|set|ban|unban|warn|mute|unmute|resetpw|delete_user|revoke_sessions|kick_tables|view_player|confirm_login_failed|(grant|revoke)_(admin|staff)|admin_create_(organizer|creator))$/;
/** These system rows begin with the name of an event, which is not an id. */
const NAMES_ONLY = new Set(['tournament_end', 'tournament_hold', 'tournament_cancel', 'tournament_snapshot_all']);

const kindOf = (action) => ID_FIRST[action]
  ?? (/tournament|^save_play_|sunday_crown/.test(action) && !NAMES_ONLY.has(action) ? 'tournament' : null);
const parsed = (text) => { try { const value = JSON.parse(text); return value && typeof value === 'object' && !Array.isArray(value) ? value : null; } catch { return null; } };
const isId = (value) => (typeof value === 'string' && value !== '' && value.length <= 200) || Number.isSafeInteger(value);

function fromJson(action, value) {
  if (action === 'undo') return targetsOf({ action: String(value.action ?? ''), detail: value.detail });
  if (action === 'settings') return [{ kind: 'settings', target: SETTINGS_TARGET }];
  if (action === 'admin_casino_config') return [{ kind: 'casino', target: SETTINGS_TARGET }];
  const named = (kind, keys) => keys.filter((key) => isId(value[key])).map((key) => ({ kind, target: String(value[key]) }));
  const own = kindOf(action);
  return [
    ...named('player', PLAYER_KEYS).filter(({ target }) => /^[1-9]\d*$/.test(target)),
    ...named('table', TABLE_KEYS), ...named('tournament', TOURNAMENT_KEYS), ...named('order', ORDER_KEYS),
    ...(own && isId(value.id) ? [{ kind: own, target: String(value.id) }] : []),
  ];
}

function fromText(action, text) {
  // Only fixed shapes are read, from the start: a nickname or a message further on could imitate one.
  const about = USER_FIRST.test(action) && /^user ([1-9]\d*)(?=$|[ :])/.exec(text);
  if (about) return [{ kind: 'player', target: about[1] }];
  const message = /^msg \d+ (\S+) user ([1-9]\d*) \(/.exec(text);
  if (action === 'chat_delete') return message ? [{ kind: 'player', target: message[2] }, ...(message[1].startsWith('table:') ? [{ kind: 'table', target: message[1].slice(6) }] : [])] : [];
  const copy = action === 'duplicate_table' && /^(\S+) -> (\S+)$/.exec(text);
  if (copy) return [copy[1], copy[2]].map((target) => ({ kind: 'table', target }));
  const kind = kindOf(action);
  const first = kind && /^(\S+?)(?=$|:? )/.exec(text)?.[1];
  if (!first) return [];
  const muted = /^\S+ user ([1-9]\d*)$/.exec(text);
  return [{ kind, target: first }, ...(muted ? [{ kind: 'player', target: muted[1] }] : [])];
}

/** `[{ kind, target }]` for one audit row; empty when it is about nothing with a page of its own. */
export function targetsOf({ action, detail }) {
  const text = String(detail ?? '');
  const value = text.startsWith('{') ? parsed(text) : null;
  const found = value ? fromJson(action, value) : fromText(action, text);
  return [...new Map(found.map((item) => [`${item.kind}\n${item.target}`, item])).values()];
}

export function ensureAuditTargets(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS audit_targets (
      kind TEXT NOT NULL, target TEXT NOT NULL, audit_id INTEGER NOT NULL, PRIMARY KEY (kind, target, audit_id)
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS audit_targets_progress (
      id INTEGER PRIMARY KEY CHECK (id = 1), last_id INTEGER NOT NULL, parser INTEGER NOT NULL, put_back INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS audit_put_back (audit_id INTEGER PRIMARY KEY);
    CREATE INDEX IF NOT EXISTS idx_audit_log_actor ON audit_log(actor, id);`);
}

const progressOf = (db) => db.prepare('SELECT * FROM audit_targets_progress WHERE id = 1').get();

/** Read the next audit rows into the index. Returns how many rows may still be waiting (0 when it is up to date). */
export function indexAuditTargets(db, rows = STEP_ROWS) {
  const newest = Number(db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM audit_log').get().id);
  // Rows put back after a restore may take free numbers below the last one read, so then all are read again.
  const putBack = Number(db.prepare('SELECT COUNT(*) AS n FROM audit_put_back').get().n);
  const before = progressOf(db);
  const isUsable = before && before.parser === PARSER_VERSION && before.put_back === putBack && before.last_id <= newest;
  if (isUsable && before.last_id === newest) return 0;
  const from = isUsable ? before.last_id : 0;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!isUsable) db.exec('DELETE FROM audit_targets');
    const next = db.prepare('SELECT id, action, detail FROM audit_log WHERE id > ? ORDER BY id LIMIT ?').all(from, rows);
    const add = db.prepare('INSERT OR IGNORE INTO audit_targets (kind, target, audit_id) VALUES (?,?,?)');
    for (const row of next) for (const { kind, target } of targetsOf(row)) add.run(kind, target, row.id);
    const last = next.at(-1)?.id ?? newest;
    db.prepare(`INSERT INTO audit_targets_progress (id, last_id, parser, put_back) VALUES (1, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET last_id = excluded.last_id, parser = excluded.parser, put_back = excluded.put_back`).run(last, PARSER_VERSION, putBack);
    db.exec('COMMIT');
    return newest - last;
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}

/** Bring the index up to date before answering. False while a long log is still being read for the first time. */
export function catchUpAuditTargets(db) {
  for (let step = 0; step < REQUEST_STEPS; step += 1) if (!indexAuditTargets(db)) return true;
  return false;
}
