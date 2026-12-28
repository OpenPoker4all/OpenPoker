// SPDX-License-Identifier: AGPL-3.0-only
/**
 * GET /api/admin/versions?kind=table|tournament|mission|banner|campaign|settings|casino&id=   every recorded version, newest first
 * GET /api/admin/versions?kind=…&id=…&version=<audit id, or 0 for "before the first record">   what to save to put it back
 *
 * Nothing extra is stored: each save already records what every field was and became, so an old version
 * is worked out by walking back from what is saved now. Putting one back is an ordinary save through the
 * ordinary route, with its limits, checks and history, and so becomes a new version itself.
 */
import { SETTINGS_TARGET, catchUpAuditTargets } from './audit-targets.js';
import { TABLE_FIELDS, TOURNAMENT_FIELDS } from './admin-history.js';
import { hasWholeChips } from './chip-units.js';
import { CAMPAIGN_FIELDS } from './campaign-rules.js';

const ROUTE = '/api/admin/versions';
const MAX_VERSIONS = 200;
const CONTENT_FIELDS = Object.freeze({
  mission: ['title', 'description', 'goal', 'reward', 'reward_kind', 'active', 'sort'],
  banner: ['slot', 'title', 'subtitle', 'image', 'link', 'enabled', 'sort'],
});
const KINDS = Object.freeze({
  table: { table: 'tables', fields: TABLE_FIELDS, save: 'save_table', remove: 'delete_table', flags: ['featured', 'enabled'] },
  // Opening, closing and cancelling an event moves entries and money, so an old version never does it.
  tournament: { table: 'tournaments', fields: TOURNAMENT_FIELDS, save: 'save_tournament', remove: 'delete_tournament', flags: ['enabled'], kept: ['status', 'enabled'] },
  mission: { table: 'missions', fields: CONTENT_FIELDS.mission, save: 'save_mission', remove: 'delete_mission', flags: ['active'] },
  banner: { table: 'banners', fields: CONTENT_FIELDS.banner, save: 'save_banner', remove: 'delete_banner', flags: ['enabled'] },
  campaign: { table: 'campaigns', fields: CAMPAIGN_FIELDS, save: 'save_campaign', remove: 'delete_campaign', flags: ['opt_in'] },
  settings: { save: 'settings', isPlatform: true },
  casino: { save: 'admin_casino_config', isPlatform: true, isSnapshot: true }, // Each save records the whole configuration.
});

const CLOSED_EVENT = Object.freeze({ status: 'cancelled', enabled: 0 });

const parsed = (text) => { try { const value = JSON.parse(text); return value && typeof value === 'object' ? value : null; } catch { return null; } };
const pick = (row, fields) => (row ? Object.fromEntries(fields.map((field) => [field, row[field] ?? null])) : null);
const isSame = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const isPast = (time) => Date.parse(time) <= Date.now();
/** Creating something replaces nothing. Older rows of missions and promotions do not say that they created it. */
const isCreation = (detail, changes, fields) => detail.created === true
  || (Boolean(fields) && fields.every((field) => field in changes) && Object.values(changes).every((change) => (change?.from ?? null) === null));
const side = (changes, name) => Object.fromEntries(Object.entries(changes).map(([field, change]) => [field, change?.[name] ?? null]));

/**
 * The versions behind `rows` (newest first). `state` is what was saved right after that change, or null
 * when the thing did not exist then. A row without old values ends the walk: what came before is unknown.
 */
export function versionsFrom(kind, current, rows) {
  if (KINDS[kind].isSnapshot) return snapshotsFrom(rows);
  const { fields, save, remove } = KINDS[kind];
  const versions = [];
  let state = current;
  for (const row of rows) {
    const about = { id: row.id, at: row.created_at, actor: row.actor };
    const detail = parsed(row.detail);
    if (row.action === remove) {
      versions.push({ ...about, event: 'deleted', changes: {}, state: null });
      state = pick(detail?.deleted, fields);
      if (!state) return { versions, isComplete: false };
      continue;
    }
    // An undo records the change it took back.
    const undone = row.action === 'undo' && detail?.action === save ? parsed(detail.detail)?.changes : null;
    if (row.action !== save && !undone) continue;
    const changes = undone ? Object.fromEntries(Object.entries(undone).map(([field, { from, to }]) => [field, { from: to, to: from }])) : kind === 'settings' ? detail : detail?.changes;
    if (!changes) return { versions: [...versions, { ...about, event: 'saved', changes: null, state: null }], isComplete: false };
    // The game itself may have changed a field since (an event starts, a daily event moves on).
    const saved = { ...state, ...side(changes, 'to') };
    const created = !undone && isCreation(detail, changes, fields);
    versions.push({ ...about, event: created ? 'created' : 'saved', changes, state: saved });
    state = created ? null : { ...saved, ...side(changes, 'from') };
  }
  return { versions: state && versions.length ? [...versions, { id: 0, at: null, actor: null, event: 'before', changes: {}, state }] : versions, isComplete: true };
}

function snapshotsFrom(rows) {
  const states = rows.map((row) => parsed(row.detail));
  const versions = rows.map((row, i) => {
    const state = states[i], older = states[i + 1];
    const changes = state && older ? Object.fromEntries(Object.keys(state).filter((key) => !isSame(older[key], state[key])).map((key) => [key, { from: older[key] ?? null, to: state[key] }])) : null;
    return { id: row.id, at: row.created_at, actor: row.actor, event: 'saved', changes, state };
  });
  return { versions, isComplete: false }; // What was set before the first save is not recorded.
}

/** `settings` is the store of admin-settings.js; `casino()` reads the saved casino configuration. */
export function createAdminVersionsRoute({ db, json, requireAdmin, settings, casino }) {
  const PLATFORM = { settings: () => settings.read(), casino };
  const currentRow = (kind, id) => db.prepare(`SELECT * FROM ${KINDS[kind].table} WHERE id = ?`).get(id) ?? null; // From the list above.
  const rowsAbout = db.prepare(`SELECT a.id, a.actor, a.action, a.detail, a.created_at FROM audit_targets t JOIN audit_log a ON a.id = t.audit_id
    WHERE t.kind = ? AND t.target = ? AND a.action IN (?, ?, ?) AND a.id NOT IN (SELECT audit_id FROM audit_put_back) ORDER BY t.audit_id DESC LIMIT ?`);

  function history(kind, id) {
    const { save, remove = save, fields, isPlatform } = KINDS[kind];
    const row = PLATFORM[kind]?.() ?? currentRow(kind, id);
    const rows = rowsAbout.all(kind, isPlatform ? SETTINGS_TARGET : id, save, remove, isPlatform ? save : 'undo', MAX_VERSIONS + 1); // Undoing a setting saves it too.
    const current = isPlatform ? row : pick(row, fields);
    const { versions, isComplete } = versionsFrom(kind, current, rows.slice(0, MAX_VERSIONS));
    const isCut = rows.length > MAX_VERSIONS;
    // Only a removal that is the newest record tells everything about what was removed.
    const deleted = !row && rows[0]?.action === remove ? parsed(rows[0].detail)?.deleted ?? null : null;
    return { row, current, deleted, versions: isCut ? versions.filter((item) => item.id !== 0) : versions, latest: rows[0]?.id ?? 0, isComplete: isComplete && !isCut };
  }

  /** The fields a put-back would change: `{ field: { from: now, to: then } }`. */
  function differences(kind, current, state) {
    const kept = KINDS[kind].kept ?? [];
    // An event that comes back is closed: opening it stays a decision of its own.
    if (kind === 'tournament' && !current) return Object.fromEntries(Object.entries({ ...state, ...CLOSED_EVENT }).map(([field, value]) => [field, { from: null, to: value }]));
    return Object.fromEntries(Object.entries(state)
      .filter(([field, value]) => !kept.includes(field) && !isSame(current?.[field], value))
      .map(([field, value]) => [field, { from: current?.[field] ?? null, to: value }]));
  }

  /** Why this thing cannot take an old version back, or null. */
  function blocked(kind, row, deleted) {
    if (KINDS[kind].isPlatform) return null;
    if (!row && !deleted) return 'What it was when it was removed is not recorded.';
    if (kind === 'tournament') {
      if (row && (row.status !== 'registering' || Number(row.entrants) > 0)) return 'Players have entered or the event has started. Change it with Edit.';
      if ((row ?? deleted)?.ruleset) return 'This event has fixed rules.';
      if (!row && isPast(deleted.start_at)) return 'Its start time has passed. Create a new event instead.';
    }
    if (kind === 'campaign' && row && row.status !== 'draft') return 'This promotion has started, so its rules stay as they are.';
    if ((kind === 'table' || kind === 'tournament') && ['owner_id', 'private', 'chip_economy', 'spin_product'].some((field) => (row ?? deleted)?.[field])) return 'This belongs to an organizer, who manages it.';
    return null;
  }

  /** The body for the ordinary save route. */
  function saveBody(kind, id, row, deleted, state, changes) {
    if (KINDS[kind].isPlatform) return side(changes, 'to');
    const { flags, kept = [] } = KINDS[kind];
    const base = row ?? deleted ?? {};
    const body = { ...(kind === 'tournament' || !row ? base : {}), ...state, ...(row ? pick(row, kept) : {}), id,
      ...(kind === 'tournament' && !row ? { ...CLOSED_EVENT, entrants: 0 } : {}), ...((kind === 'banner' || kind === 'campaign') && !row ? { putBack: true } : {}) };
    return { ...body, ...Object.fromEntries(flags.map((flag) => [flag, Boolean(body[flag])])) };
  }

  function answer(kind, id, version) {
    const { row, current, deleted, versions: found, latest, isComplete } = history(kind, id);
    // A start that has passed would make the event begin or be cancelled at once, so it stays as it is.
    const base = row ?? deleted;
    const versions = kind !== 'tournament' || !base ? found
      : found.map((item) => (item.state && isPast(item.state.start_at) ? { ...item, state: { ...item.state, start_at: base.start_at } } : item));
    if (!row && !found.length) return { status: 404, body: { error: 'Nothing is recorded under this ID.' } };
    const reason = blocked(kind, row, deleted);
    /** Settings that are gone or no longer allowed stay as they are. */
    const allowed = (changes) => (kind !== 'settings' ? changes
      : Object.fromEntries(Object.entries(changes).filter(([key, change]) => change.to !== null && !settings.errors({ [key]: change.to }).length)));
    const putBack = (state) => (state ? allowed(differences(kind, current, state)) : {});
    if (version === null) {
      return { status: 200, body: { kind, id, exists: Boolean(row), name: String((row ?? deleted)?.name ?? (row ?? deleted)?.title ?? id), current, latest, isComplete, blocked: reason, wholeChips: hasWholeChips(row ?? deleted),
        versions: versions.map(({ state, ...rest }) => ({ ...rest, putBack: putBack(state) })) } };
    }
    const wanted = versions.find((item) => item.id === version && item.state);
    if (!wanted) return { status: 404, body: { error: 'This version is not known.' } };
    if (reason) return { status: 409, body: { error: reason } };
    const changes = putBack(wanted.state);
    if (!Object.keys(changes).length) return { status: 409, body: { error: 'This is already what is saved.' } };
    return { status: 200, body: { latest, changes, save: saveBody(kind, id, row, deleted, wanted.state, changes) } };
  }

  return function handle(req, res, url) {
    if (url.pathname !== ROUTE) return false;
    if (!requireAdmin(req, res)) return true;
    if (req.method !== 'GET') { json(res, 405, { error: 'method not allowed' }); return true; }
    const kind = url.searchParams.get('kind') ?? '', id = url.searchParams.get('id') ?? '';
    const version = url.searchParams.get('version');
    if (!Object.hasOwn(KINDS, kind) || (!KINDS[kind].isPlatform && !id) || id.length > 200 || (version !== null && !/^\d{1,15}$/.test(version))) {
      json(res, 400, { error: 'Unknown kind, ID or version' });
      return true;
    }
    if (!catchUpAuditTargets(db)) { json(res, 503, { error: 'The history is still being prepared. Try again in a moment.' }); return true; }
    const result = answer(kind, id, version === null ? null : Number(version));
    json(res, result.status, result.body);
    return true;
  };
}
