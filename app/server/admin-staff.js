// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Staff roles: people who help players without being administrators.
 *
 * A staff member keeps is_admin = 0, so every check that asks for an administrator (money, games,
 * settings, roles, and an older build after a rollback) refuses them. requireAdmin() lets them
 * through only for the requests listed here; anything not listed is refused.
 */
import { db, publicUser } from './db.js';

const get = (pattern) => ({ method: 'GET', pattern });
const post = (pattern) => ({ method: 'POST', pattern });

const REQUESTS = new Map([['support', [
  get(/^\/api\/admin\/attention$/),
  get(/^\/api\/admin\/users$/),
  get(/^\/api\/admin\/users\/\d+\/details$/),
  post(/^\/api\/admin\/users\/\d+$/), // The action is checked by staffMayAct.
  post(/^\/api\/admin\/users\/\d+\/message$/),
  get(/^\/api\/admin\/support$/),
  post(/^\/api\/admin\/support\/\d+$/),
  get(/^\/api\/admin\/reports$/),
  post(/^\/api\/admin\/reports\/\d+$/),
  get(/^\/api\/admin\/hands\/[^/]+$/),
  get(/^\/api\/admin\/chat$/),
  post(/^\/api\/admin\/chat\/\d+\/delete$/),
]]]);

const USER_ACTIONS = new Map([['support', ['mute', 'unmute', 'revoke_sessions', 'kick_tables']]]);

export const STAFF_ROLES = Object.freeze([...REQUESTS.keys()]);
export const STAFF_REFUSED = 'Your staff role does not include this. Ask an administrator.';

export const STAFF_KEY_REFUSED = 'This access key works only with its own support account.';

/** Whether this person may use the private connection with the key issued to `keyUserId`: never an administrator. */
export const staffMayUseKey = (person, keyUserId) => person.id === keyUserId && !person.is_admin && Boolean(person.staff_role);

/** Whether this role may send this request at all. */
export const staffMayCall = (role, method, pathname) =>
  (REQUESTS.get(role) ?? []).some((rule) => rule.method === method && rule.pattern.test(pathname));

/** Whether this staff member may take this action on this account: never on an admin or other staff. */
export const staffMayAct = (actor, action, target) =>
  (USER_ACTIONS.get(actor.staff_role) ?? []).includes(action) && !target?.is_admin && !target?.staff_role;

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

/** A player's details as staff see them: no private cards, payout details, coupon codes or connection code. */
export const staffDossier = (dossier) => ({
  ...dossier,
  recentHands: dossier.recentHands.map((hand) => pick(hand, STAFF_HAND_FIELDS)),
  buybacks: dossier.buybacks.map((row) => without(row, ['payment_details', 'report_details'])),
  clubCoupons: dossier.clubCoupons.map((row) => without(row, ['code'])),
  nervixPayConnection: dossier.nervixPayConnection && without(dossier.nervixPayConnection, ['userCode', 'verificationUri']),
});

/** Give or take away a staff role. Returns `{ status, body }` for the HTTP layer. */
export function setStaffRole(actor, targetId, role) {
  if (role !== null && !STAFF_ROLES.includes(role)) return { status: 400, body: { error: `role must be ${STAFF_ROLES.join(', ')} or null` } };
  db.exec('BEGIN IMMEDIATE');
  try {
    const target = db.prepare('SELECT * FROM users WHERE id = ? AND deleted_at IS NULL').get(targetId);
    const refusal = !target ? { status: 404, body: { error: 'not found' } }
      : target.is_admin ? { status: 409, body: { error: 'An administrator already has full access.' } } : null;
    if (refusal) { db.exec('ROLLBACK'); return refusal; }
    if ((target.staff_role ?? null) !== role) {
      db.prepare('UPDATE users SET staff_role = ? WHERE id = ?').run(role, targetId);
      db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)')
        .run(actor.login, role ? 'grant_staff' : 'revoke_staff', `user ${targetId} (${target.login}): ${role ?? target.staff_role}`);
    }
    db.exec('COMMIT');
    return { status: 200, body: { ok: true, user: publicUser({ ...target, staff_role: role }) } };
  } catch (error) { db.exec('ROLLBACK'); throw error; }
}
