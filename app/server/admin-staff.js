// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Staff roles: people who help players without being administrators.
 *
 * A staff member keeps is_admin = 0, so every check that asks for an administrator (money, games,
 * settings, roles, and an older build after a rollback) refuses them. requireAdmin() lets them
 * through only for the requests listed here; anything not listed is refused.
 */
import { db, publicUser } from './db.js';
import { MAX_STAFF_DAYS, isStaffTerm, saveStaffAccess } from './staff-access.js';

const get = (pattern) => ({ method: 'GET', pattern });
const post = (pattern) => ({ method: 'POST', pattern });

const PEOPLE = [get(/^\/api\/admin\/users$/), get(/^\/api\/admin\/users\/\d+\/details$/)];
const ACT_ON_PEOPLE = [post(/^\/api\/admin\/users\/\d+$/), post(/^\/api\/admin\/users\/\d+\/message$/)]; // The action is checked by staffMayAct.
const REPORTS = [get(/^\/api\/admin\/reports$/), post(/^\/api\/admin\/reports\/\d+$/), get(/^\/api\/admin\/hands\/[^/]+$/)];
const CHAT = [get(/^\/api\/admin\/chat$/), post(/^\/api\/admin\/chat\/\d+\/delete$/)];
const EVENTS = [get(/^\/api\/admin\/tournaments\/live$/), get(/^\/api\/admin\/rotation-health$/)];
const ATTENTION = get(/^\/api\/admin\/attention$/);
const EVENT_ACTION = /^\/api\/admin\/tournaments\/([^/]+)\/(?:pause|resume|announce|unregister)$/;

const REQUESTS = new Map([
  ['support', [ATTENTION, ...PEOPLE, ...ACT_ON_PEOPLE, ...REPORTS, ...CHAT, get(/^\/api\/admin\/support$/), post(/^\/api\/admin\/support\/\d+$/)]],
  ['community', [ATTENTION, ...PEOPLE, ...ACT_ON_PEOPLE, ...REPORTS, ...CHAT, post(/^\/api\/admin\/chat$/)]],
  ['tournaments', [ATTENTION, ...EVENTS, get(/^\/api\/admin\/tournaments$/), get(/^\/api\/admin\/tournaments\/[^/]+\/control$/), post(EVENT_ACTION)]],
  ['finance', [ATTENTION, ...PEOPLE, get(/^\/api\/admin\/transactions(\/kinds)?$/), get(/^\/api\/admin\/closes(\/(now|\d+))?$/), post(/^\/api\/admin\/closes\/\d+\/explain$/)]],
  ['fairplay', [ATTENTION, ...PEOPLE, ...ACT_ON_PEOPLE, ...REPORTS, get(/^\/api\/admin\/users\/\d+\/sanctions$/), get(/^\/api\/admin\/fair-play(\/cases\/\d+)?$/),
    post(/^\/api\/admin\/fair-play\/(scan|signals\/\d+\/clear|cases(\/\d+\/(items|close|reopen))?)$/)]],
  ['viewer', [ATTENTION, ...EVENTS, get(/^\/api\/admin\/platform$/)]],
]);

const HELP = ['mute', 'unmute', 'revoke_sessions', 'kick_tables'];
const USER_ACTIONS = new Map([['support', HELP], ['community', ['mute', 'unmute', 'kick_tables']], ['fairplay', ['warn', 'ban', 'kick_tables']]]);
/** The longest ban staff may give. A longer one is an administrator's decision. */
export const STAFF_BAN_DAYS = 7;

export const STAFF_ROLES = Object.freeze([...REQUESTS.keys()]);
export const STAFF_REFUSED = 'Your staff role does not include this. Ask an administrator.';

export const STAFF_KEY_REFUSED = 'This access key works only with its own support account.';

/** Whether this person may use the private connection with the key issued to `keyUserId`: never an administrator. */
export const staffMayUseKey = (person, keyUserId) => person.id === keyUserId && !person.is_admin && Boolean(person.staff_role);

/** Staff read pages, never whole tables as a file. */
export const isStaffExport = (url) => url.searchParams.get('format') === 'csv';

/** Whether this role may send this request at all. */
export const staffMayCall = (role, method, pathname) =>
  (REQUESTS.get(role) ?? []).some((rule) => rule.method === method && rule.pattern.test(pathname));

/** Whether this staff member may take this action on this account: never on an admin or other staff. */
export const staffMayAct = (actor, action, target, { days } = {}) =>
  (USER_ACTIONS.get(actor.staff_role) ?? []).includes(action) && !target?.is_admin && !target?.staff_role
  // A new ban replaces the running one, so staff may not touch that: a day would undo a year.
  && (action !== 'ban' || (Number.isSafeInteger(days) && days >= 1 && days <= STAFF_BAN_DAYS && !target?.banned));

/** Why this staff member may not run this event, or null. Staff may also play here, but not in an event they run. */
export function staffEventRefusal(actor, method, pathname) {
  const encoded = method === 'POST' && EVENT_ACTION.exec(pathname)?.[1];
  if (!encoded) return null;
  let id;
  try { id = decodeURIComponent(encoded); } catch { return STAFF_REFUSED; }
  return db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').get(id, actor.id) ? 'You entered this tournament, so someone else must run it.' : null;
}

const wasRunBy = db.prepare(`SELECT 1 FROM audit_log WHERE actor = ?
  AND action IN ('admin_tournament_pause', 'admin_tournament_resume', 'admin_tournament_announce', 'admin_tournament_unregister')
  AND CASE WHEN json_valid(detail) THEN json_extract(detail, '$.id') = ? AND json_extract(detail, '$.run') = ? END LIMIT 1`);

/**
 * The other half of staffEventRefusal: why this person may not enter this event, or null. It is read from the record
 * of what they did, so it still counts after the role is gone. A daily event keeps its ID; `run_id` names one run.
 */
export const staffEntryRefusal = (person, event) =>
  (!person.is_admin && wasRunBy.get(person.login, event.id, event.run_id) ? 'You helped run this tournament, so you cannot enter it.' : null);

/** Only these roles see how a player can be reached and paid: they answer about it. */
export const seesContact = (actor) => Boolean(actor.is_admin) || ['support', 'finance'].includes(actor.staff_role);
const withoutEmail = ({ email: _email, ...user }) => user;
/** An account in a list, as this person may see it. */
export const staffUser = (actor, user) => (seesContact(actor) ? user : withoutEmail(user));

/** Whether this person may close reports about, or delete chat lines by, this account. Staff: ordinary players only. */
export const mayModerate = (actor, person) =>
  Boolean(actor.is_admin) || Boolean(person?.id && person.id !== actor.id && !person.is_admin && !person.staff_role);

const STAFF_HAND_FIELDS = ['id', 'hand_id', 'hand_no', 'tournament_id', 'table_id', 'table_name', 'game', 'board', 'pot', 'created_at', 'whole_chips'];
const STAFF_SEAT_FIELDS = ['id', 'seat', 'nick', 'position', 'stack', 'win', 'isBot'];
const pick = (row, fields) => Object.fromEntries(fields.filter((field) => field in row).map((field) => [field, row[field]]));

/** A recorded hand without anyone's private cards: staff may also play here. Only listed fields are passed on. */
export const staffHand = (hand) => ({
  ...pick(hand, STAFF_HAND_FIELDS),
  players: hand.players.map((player) => pick(player, STAFF_SEAT_FIELDS)),
  result: {},
});

const without = (row, fields) => Object.fromEntries(Object.entries(row).filter(([key]) => !fields.includes(key)));

const PAYMENT_KEYS = ['payment_details', 'report_details', 'report_network', 'receipt', 'payment_link_id', 'merchant_id', 'idempotency_key', 'reference'];
const withoutPaymentKeys = (rows) => (rows ?? []).map((row) => without(row, PAYMENT_KEYS));
const NO_PAYMENTS = Object.freeze({ tickets: [], buybacks: [], fundingRequests: [], sessionCredits: [], clubEntryOrders: [], clubCoupons: [], welcomeCoupons: [], chipBalances: [], serviceBilling: null, nervixPayConnection: null });

/** What this role needs to know about a player. Payments and email are for Support and Finance; Community works with words, not money. */
export function staffDossier(dossier, actor) {
  const seen = withoutSecrets(dossier);
  if (seesContact(actor)) return seen;
  return { ...seen, ...NO_PAYMENTS, user: staffUser(actor, seen.user), ...(actor.staff_role === 'fairplay' ? {} : { recentTransactions: [] }) };
}

/** No private cards, payout details, payment references, coupon codes or connection code. */
const withoutSecrets = (dossier) => ({
  ...dossier,
  recentHands: dossier.recentHands.map((hand) => pick(hand, STAFF_HAND_FIELDS)),
  buybacks: withoutPaymentKeys(dossier.buybacks),
  fundingRequests: withoutPaymentKeys(dossier.fundingRequests),
  sessionCredits: withoutPaymentKeys(dossier.sessionCredits),
  clubEntryOrders: withoutPaymentKeys(dossier.clubEntryOrders),
  clubCoupons: dossier.clubCoupons.map((row) => without(row, ['code'])),
  nervixPayConnection: dossier.nervixPayConnection && without(dossier.nervixPayConnection, ['userCode', 'verificationUri']),
});

/** Give or take away a staff role. `days` sets the end, null means no end, undefined keeps the end of a role already held. Returns `{ status, body }` for the HTTP layer. */
export function setStaffRole(actor, targetId, role, days) {
  if (role !== null && !STAFF_ROLES.includes(role)) return { status: 400, body: { error: `role must be ${STAFF_ROLES.join(', ')} or null` } };
  if (role !== null && days != null && !isStaffTerm(days)) return { status: 400, body: { error: `Choose 1 to ${MAX_STAFF_DAYS} days, or no end.` } };
  db.exec('BEGIN IMMEDIATE');
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(targetId);
    const refusal = !target ? { status: 404, body: { error: 'not found' } }
      : target.is_admin ? { status: 409, body: { error: 'An administrator already has full access.' } } : null;
    if (refusal) { db.exec('ROLLBACK'); return refusal; }
    const term = role && !(days === undefined && target.staff_role) ? saveStaffAccess(actor, targetId, days) : null;
    if ((target.staff_role ?? null) !== role || term?.isChanged) {
      db.prepare('UPDATE users SET staff_role = ? WHERE id = ?').run(role, targetId);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)')
        .run(actor.login, role ? 'grant_staff' : 'revoke_staff', `user ${targetId} (${target.login}): ${role ?? target.staff_role}${term?.until ? ` until ${term.until}` : ''}`);
    }
    db.exec('COMMIT');
    return { status: 200, body: { ok: true, user: publicUser({ ...target, staff_role: role }) } };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
