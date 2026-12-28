// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The admin "set" action on one player: check every field first, then write them all together.
 * A refused edit therefore changes nothing.
 */
import { changedFields } from './admin-history.js';
import { toInt } from './validate.js';

const WALLETS = { balance: 'USD', play_chips: 'PLAY', tickets: 'TICKET', gems: 'GEM' };
const COUNTERS = ['xp', 'vip_level', 'vip_points'];
const CONTROL = /[\u0000-\u001f]/;

/** What the edit would write: `{ error }`, or `{ deltas, columns }`. */
export function planUserEdit(target, body) {
  const deltas = [];
  const columns = [];
  for (const [field, currency] of Object.entries(WALLETS)) {
    if (body[field] == null) continue;
    if (field === 'play_chips' && body.balance != null) continue; // Old clients submit both aliases; balance is canonical.
    const next = toInt(body[field], { min: 0, max: 1e13 });
    if (next === null) return { error: `Invalid value for ${field}` };
    const isAlias = field === 'play_chips';
    const delta = isAlias ? next * 100 - target.balance : next - Number(target[field] || 0);
    if (delta !== 0) deltas.push({ field, delta, currency: isAlias ? 'USD' : currency });
  }
  for (const field of COUNTERS) {
    if (body[field] == null) continue;
    const next = toInt(body[field], { min: 0, max: 1e12 });
    if (next === null) return { error: `Invalid value for ${field}` };
    columns.push([field, next]);
  }
  if (body.nick != null) {
    const nick = String(body.nick).trim();
    if (nick.length < 2 || nick.length > 24 || CONTROL.test(nick)) return { error: 'Nickname must be 2 to 24 characters' };
    columns.push(['nick', nick]);
  }
  if (body.email != null) {
    const email = String(body.email).trim();
    if (email.length > 120 || CONTROL.test(email)) return { error: 'Email must be at most 120 characters' };
    columns.push(['email', email]);
  }
  return { deltas, columns };
}

/** @returns {{ status: number, body: object }} */
export function setUserFields({ db, addTransaction, issue, confirmed }, actor, target, body) {
  // The form names the values it showed; if play has changed one since, nothing is saved.
  const stale = ['balance', 'tickets'].filter((field) => body.expected?.[field] != null && body.expected[field] !== target[field]);
  if (stale.length) return { status: 409, body: { error: `The ${stale.join(' and ')} changed while you were editing. Nothing was saved; open the player again.`, code: 'user_changed' } };
  const plan = planUserEdit(target, body);
  if (plan.error) return { status: 400, body: { error: plan.error } };
  const amounts = plan.deltas.map(({ delta, currency }) => ({ currency, amount: delta }));
  const refusal = issue.check(actor, amounts, { confirmed });
  if (refusal) return refusal;
  const edited = [...plan.deltas.map(({ field }) => (field === 'play_chips' ? 'balance' : field)), ...plan.columns.map(([column]) => column)];
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const { field, delta, currency } of plan.deltas) addTransaction(target.id, 'admin_set', delta, `Admin set ${field} by ${actor.login}`, currency);
    issue.record(actor, amounts, 'player edit');
    // Column names come from the fixed lists above, never from the request.
    for (const [column, value] of plan.columns) db.prepare(`UPDATE users SET ${column} = ? WHERE id = ?`).run(value, target.id);
    const changes = changedFields(target, db.prepare('SELECT * FROM users WHERE id = ?').get(target.id), edited);
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(actor.login, 'set', JSON.stringify({ userId: target.id, changes }));
    db.exec('COMMIT');
  } catch (error) { db.exec('ROLLBACK'); throw error; }
  return { status: 200, body: { ok: true } };
}
