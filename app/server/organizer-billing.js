// SPDX-License-Identifier: AGPL-3.0-only
import { configureOwnerWaiver, ownerCovered } from './owner-waiver.js';
// Service credits are separate from poker chips and publisher commission credits.
import { randomUUID } from 'node:crypto';
import { claimTopup, ensureTopupReceipts, importTopups } from './topup-receipts.js';
import { ECOSYSTEM_TARIFFS, cashHourTierSummary, tournamentPlayerFeeCents } from './ecosystem-plugins.js';
export const ORGANIZER_TARIFFS = Object.freeze({ membership: 900, cash_setup: 1000, tournament_setup: 500, spin_setup: 300, reschedule: 100, cash_hour: 500, cash_start: 500,
  cash_hour_tiers: Object.freeze([
    { through: 50, cents: 500 }, { through: 100, cents: 400 }, { through: 200, cents: 300 },
    { through: 500, cents: 200 }, { through: null, cents: 100 },
  ].map(Object.freeze)),
});
export { ECOSYSTEM_TARIFFS };
export const SQUEEZE_3D_PRICES = Object.freeze({ monthly: 100, lifetime: 1000 });
// Launch offer: the first 500 members get everything the platform itself charges for free for 7 days, with
// no payment: Organizer and Creator membership, every plugin fee and 3D Card Squeeze. Prices set by clubs
// and creators are not part of it.
export const ORGANIZER_FREE_WEEK = Object.freeze({ days: 7, limit: 500 });
// Fees for using the organizer plugins. Fee credit and the free week cover only these.
const PLUGIN_FEE_KINDS = Object.freeze(['setup', 'cash_hour', 'reschedule', 'table_edit', 'tournament_entrants']);
const HOUR = 3600000;
const MAX_CENTS = 9_000_000_000;
function fail(message, status = 400, code = 'organizer_billing_invalid') {
  throw Object.assign(new Error(message), { status, code });
}
function uid(value) {
  if (!Number.isSafeInteger(value) || value < 1) fail('Invalid user ID.');
  return value;
}
function key(value) {
  if (typeof value !== 'string' || !/^[\w:.\-]{1,160}$/.test(value)) fail('Invalid idempotency key.');
  return value;
}
function nextMonth(ms) {
  const date = new Date(ms), day = date.getUTCDate();
  date.setUTCDate(1); date.setUTCMonth(date.getUTCMonth() + 1);
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, last));
  return date.toISOString();
}
function transaction(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN IMMEDIATE');
  try { const result = fn(); db.exec('COMMIT'); return result; }
  catch (error) { db.exec('ROLLBACK'); throw error; }
}

const FIRST_ENTRY_BONUS_MAX_CENTS = 100;

/**
 * Replays grants in order, oldest spent first, and remembers which grants paid each charge.
 * A row is { grant, cents }, { takeBack, cents }, { restore } or { spend, cents }.
 */
function replayGrants(rows) {
  const left = new Map(), granted = new Map(), takenBack = new Map(), spentOn = new Map();
  const add = (map, key, cents) => map.set(key, (map.get(key) ?? 0) + cents);
  const use = (cents, first) => {
    const used = [];
    for (const key of first === undefined ? left.keys() : [first, ...left.keys()]) {
      const part = Math.min(cents, left.get(key) ?? 0);
      if (part <= 0) continue;
      left.set(key, left.get(key) - part); cents -= part; used.push([key, part]);
    }
    return used;
  };
  for (const row of rows) {
    if (row.grant !== undefined) { add(left, row.grant, row.cents); add(granted, row.grant, row.cents); }
    else if (row.takeBack !== undefined) { use(row.cents, row.takeBack); add(takenBack, row.takeBack, row.cents); }
    else if (row.restore !== undefined) for (const [key, cents] of spentOn.get(row.restore) ?? []) add(left, key, cents);
    else spentOn.set(row.spend, use(row.cents));
  }
  return { left, spentOn, owed: (key) => (granted.get(key) ?? 0) - (takenBack.get(key) ?? 0) };
}

// Replay only on refund/pack requests. Service charges use grants first, in ledger order.
// A later grant cannot restore paid funds that were already spent.
export function serviceOnlyCents(db,id) {
  let restricted = 0;
  // Include any opening balance imported without ledger rows. Historical pack
  // purchases and refunds could consume grants before restrictions existed.
  let running = db.prepare(`SELECT balance_cents - COALESCE(
    (SELECT SUM(amount_cents) FROM organizer_billing_ledger WHERE user_id=?),0
  ) AS opening FROM organizer_billing_accounts WHERE user_id=?`).get(id,id)?.opening ?? 0;
  const held = new Map(), spentOnSetup = new Map();
  const rows = db.prepare('SELECT kind,amount_cents,reference FROM organizer_billing_ledger WHERE user_id=? ORDER BY id');
  for (const {kind,amount_cents,reference} of rows.iterate(id)) {
    running += amount_cents;
    if (['coupon_credit','promotional_credit','welcome_credit','house_credit'].includes(kind)) restricted += amount_cents;
    else if (kind === 'credit_refund_reserved') {
      held.set(reference, Math.max(0,restricted - Math.max(0,running)));
    } else if (kind === 'credit_refund_cancelled') {
      const reserve = reference.replace(/:cancel$/,':reserve');
      restricted += held.get(reserve) ?? 0;
      held.delete(reserve);
    } else if (kind === 'setup_refund') {
      // Granted credits that paid a fee come back as granted credits: a cancelled event must not
      // turn a coupon into money that can be refunded.
      restricted += spentOnSetup.get(reference.replace(/^refund:/,'')) ?? 0;
    } else if (amount_cents < 0 && kind !== 'chip_pack') {
      const before = restricted;
      restricted = Math.max(0,restricted + amount_cents);
      if (kind === 'setup') spentOnSetup.set(reference, before - restricted);
    }
    restricted = Math.min(restricted,Math.max(0,running));
  }
  return restricted;
}

export function createOrganizerBilling({ db, now = Date.now, mode = 'off', onOrganizerMembership = null, ownerWaiverId = null }) {
  if (!['off', 'enforce'].includes(mode)) fail('Billing mode must be off or enforce.');
  db.exec(`
    CREATE TABLE IF NOT EXISTS welcome_coupons (
      user_id INTEGER NOT NULL REFERENCES users(id), role TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      expires_at TEXT NOT NULL, claimed_at TEXT, PRIMARY KEY(user_id,role)
    );
    CREATE TABLE IF NOT EXISTS credit_promotions (
      code TEXT PRIMARY KEY, audience TEXT NOT NULL, amount_cents INTEGER NOT NULL,
      claim_limit INTEGER NOT NULL, expires_at TEXT NOT NULL, created_by INTEGER NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL, stopped_at TEXT
    );
    CREATE TABLE IF NOT EXISTS credit_promo_claims (
      id INTEGER PRIMARY KEY AUTOINCREMENT, code TEXT NOT NULL REFERENCES credit_promotions(code), user_id INTEGER NOT NULL REFERENCES users(id),
      claimed_at TEXT NOT NULL, UNIQUE(code,user_id)
    );
    CREATE TABLE IF NOT EXISTS organizer_fee_credit_movements (reference TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), amount_cents INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS organizer_fee_credit_user ON organizer_fee_credit_movements(user_id);
    CREATE TABLE IF NOT EXISTS organizer_billing_accounts (user_id INTEGER PRIMARY KEY REFERENCES users(id), balance_cents INTEGER NOT NULL DEFAULT 0 CHECK(balance_cents >= 0));
    CREATE TABLE IF NOT EXISTS organizer_billing_memberships (user_id INTEGER NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK(role IN ('organizer','contributor')), active INTEGER NOT NULL DEFAULT 1, expires_at TEXT NOT NULL, PRIMARY KEY(user_id,role));
    CREATE TABLE IF NOT EXISTS organizer_billing_ledger (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id), kind TEXT NOT NULL, amount_cents INTEGER NOT NULL, reference TEXT NOT NULL UNIQUE, resource_id TEXT, metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_billing_operations (user_id INTEGER NOT NULL REFERENCES users(id), idempotency_key TEXT NOT NULL, kind TEXT NOT NULL, payload TEXT NOT NULL, result_id TEXT, created_at TEXT NOT NULL, PRIMARY KEY(user_id,idempotency_key));
    CREATE TABLE IF NOT EXISTS squeeze_3d_entitlements (user_id INTEGER PRIMARY KEY REFERENCES users(id), plan TEXT NOT NULL CHECK(plan IN ('monthly','lifetime')), expires_at TEXT, updated_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_cash_sessions (user_id INTEGER NOT NULL REFERENCES users(id), table_id TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, paid_until TEXT NOT NULL, next_charge_at TEXT NOT NULL, started_at TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS organizer_billing_refunds (
      request_id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id), original_reference TEXT NOT NULL,
      original_ledger_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      status TEXT NOT NULL CHECK(status IN ('reserved','paid','cancelled')), external_reference TEXT UNIQUE,
      reason TEXT NOT NULL, actor_id INTEGER NOT NULL, cancelled_reason TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizer_auto_renewals (
      user_id INTEGER PRIMARY KEY REFERENCES users(id), due_at TEXT NOT NULL, price_cents INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS organizer_renewal_due ON organizer_auto_renewals(due_at);
    CREATE TABLE IF NOT EXISTS organizer_free_weeks (user_id INTEGER PRIMARY KEY REFERENCES users(id), started_at TEXT NOT NULL, expires_at TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS organizer_free_weeks_no_update BEFORE UPDATE ON organizer_free_weeks BEGIN SELECT RAISE(ABORT,'immutable free week'); END;
    CREATE TRIGGER IF NOT EXISTS organizer_free_weeks_no_delete BEFORE DELETE ON organizer_free_weeks BEGIN SELECT RAISE(ABORT,'immutable free week'); END;
    CREATE TRIGGER IF NOT EXISTS organizer_billing_ledger_no_update BEFORE UPDATE ON organizer_billing_ledger BEGIN SELECT RAISE(ABORT,'immutable billing ledger'); END;
    CREATE TRIGGER IF NOT EXISTS organizer_billing_ledger_no_delete BEFORE DELETE ON organizer_billing_ledger BEGIN SELECT RAISE(ABORT,'immutable billing ledger'); END;
    CREATE INDEX IF NOT EXISTS organizer_billing_paid_hours ON organizer_billing_ledger(user_id,kind);
  `);
  ensureTopupReceipts(db);
  transaction(db, () => importTopups(db, db.prepare("SELECT user_id,amount_cents,reference,created_at FROM organizer_billing_ledger WHERE kind='credit_topup' ORDER BY id").all()
    .map(row => ({ account: `organizer:${row.user_id}`, userId: row.user_id, amountCents: row.amount_cents, ledgerReference: row.reference,
      reference: row.reference.slice('topup:'.length), createdAt: row.created_at }))));
  const stamp = () => new Date(now()).toISOString();
  configureOwnerWaiver(db, mode === 'enforce' ? ownerWaiverId : null);
  const coveredByOwnerPlan = id => ownerCovered(db, id);
  function rejectCoveredPurchase(id) {
    if (coveredByOwnerPlan(id)) fail('Already covered by owner access.', 409, 'owner_covered');
  }
  // Restarted servers never charge for hours when they could not serve games.
  if (mode === 'enforce') db.prepare('UPDATE organizer_cash_sessions SET active=0 WHERE paid_until<=?').run(stamp());
  const activeUser = (id) => db.prepare('SELECT id FROM users WHERE id=? AND deleted_at IS NULL AND banned=0').get(uid(id));
  function user(id) { if (!activeUser(id)) fail('Active user required.', 403, 'user_inactive'); }
  function existingUser(id) { if (!db.prepare('SELECT id FROM users WHERE id=?').get(uid(id))) fail('User not found.', 404, 'user_not_found'); }
  function enabled() { if (mode !== 'enforce') fail('Organizer billing is disabled.', 409, 'billing_disabled'); }
  const ensure = (id) => db.prepare('INSERT OR IGNORE INTO organizer_billing_accounts(user_id) VALUES (?)').run(uid(id));
  const balance = (id) => db.prepare('SELECT balance_cents FROM organizer_billing_accounts WHERE user_id=?').get(id)?.balance_cents || 0;
  function operator(id) {
    user(id);
    if (!db.prepare('SELECT id FROM users WHERE id=? AND is_admin=1').get(id)) fail('Verified operator required.', 403, 'operator_required');
    return id;
  }
  function boundedText(value, name, max = 160) {
    if (typeof value !== 'string' || !value.trim() || value.trim().length > max) fail(`${name} must contain 1–${max} characters.`);
    return value.trim();
  }
  function access(id, role) {
    if (['organizer','contributor'].includes(role) && coveredByOwnerPlan(id)) return { active:true, expires_at:null };
    const row = db.prepare('SELECT * FROM organizer_billing_memberships WHERE user_id=? AND role=?').get(id, role);
    return { active: !!row && row.active === 1 && Date.parse(row.expires_at) > now(), expires_at: row?.expires_at || null };
  }
  function requireMembership(id, role) {
    user(id);
    const membership = access(id, role);
    if (mode === 'enforce' && !membership.active) fail(`Active ${role === 'contributor' ? 'Creator' : role} membership required.`, 402, 'membership_required');
    return membership;
  }
  const feeCredit = id => db.prepare('SELECT COALESCE(SUM(amount_cents),0) AS cents FROM organizer_fee_credit_movements WHERE user_id=?').get(id).cents;
  function feeMovement(id, reference, cents) {
    db.prepare('INSERT INTO organizer_fee_credit_movements(reference,user_id,amount_cents) VALUES(?,?,?)').run(reference,id,cents);
  }
  function grantEntryFeeCredit({ organizerId, reference, amountCents }) {
    if (!db.isTransaction || !Number.isSafeInteger(amountCents) || amountCents <= 0) fail('Invalid entry fee credit settlement.');
    requireMembership(organizerId, 'organizer');
    feeMovement(organizerId, 'entry:' + reference, amountCents);
  }
  /**
   * Take back an entry's own unspent fee credit after a refund, never another entry's. Returns what was taken.
   * Credit already used on fees stays used, unless a cancelled tournament returns it: then it goes too.
   */
  function reverseEntryFeeCredit({ organizerId, reference, amountCents }) {
    if (!db.isTransaction || !Number.isSafeInteger(amountCents) || amountCents <= 0) fail('Invalid entry fee credit reversal.');
    const available = Math.min(amountCents, entryFeeGrants(organizerId).left.get(reference) ?? 0);
    if (available) feeMovement(organizerId, 'entry-refund:' + reference, -available);
    return available;
  }
  function account(id) {
    user(id);
    const tier = cashTier(id);
    return { mode, owner_waiver: coveredByOwnerPlan(id), organizer_auto_renew: !!db.prepare('SELECT 1 FROM organizer_auto_renewals WHERE user_id=?').get(id), balance_cents: balance(id), fee_credit_cents: feeCredit(id), cash_usage: { paid_hours: tier.paid_hours, next_hour: tier.next_hour, next_hour_cents: tier.next_hour_cents }, cash_tier: tier, memberships: { organizer: access(id, 'organizer'), contributor: access(id, 'contributor') }, organizer_free_week: freeWeek(id) };
  }
  const freeWeekRow = (id) => db.prepare('SELECT started_at,expires_at FROM organizer_free_weeks WHERE user_id=?').get(id);
  function onFreeWeek(id) {
    const row = freeWeekRow(id);
    return !!row && Date.parse(row.expires_at) > now();
  }
  function freeWeek(id) {
    const row = freeWeekRow(id);
    const remaining = Math.max(0, ORGANIZER_FREE_WEEK.limit - db.prepare('SELECT COUNT(*) n FROM organizer_free_weeks').get().n);
    return { ...ORGANIZER_FREE_WEEK, remaining, available: mode === 'enforce' && !coveredByOwnerPlan(id) && !row && remaining > 0, used: !!row,
      active: !!row && Date.parse(row.expires_at) > now(), started_at: row?.started_at || null, expires_at: row?.expires_at || null };
  }
  function cashTier(id) {
    // The immutable ledger also includes hours paid before tiered pricing launched.
    const paid_hours = db.prepare("SELECT COUNT(*) n FROM organizer_billing_ledger WHERE user_id=? AND kind='cash_hour' AND json_extract(metadata,'$.free_week') IS NULL AND json_extract(metadata,'$.owner_waiver') IS NULL").get(id).n;
    return cashHourTierSummary(paid_hours);
  }
  function cashUsage(id) {
    const tier = cashTier(id);
    return { paid_hours: tier.paid_hours, next_hour: tier.next_hour, next_hour_cents: tier.next_hour_cents };
  }
  function canPayCashHour(id) {
    return coveredByOwnerPlan(id) || onFreeWeek(id) || balance(id) + feeCredit(id) >= cashUsage(id).next_hour_cents;
  }
  function chargeCashHour(id, reference, tableId, consent) {
    const usage = cashUsage(id);
    debit(id, usage.next_hour_cents, 'cash_hour', reference, tableId, { paid_hour: usage.next_hour, rate_cents: usage.next_hour_cents }, consent);
  }
  function journal(id, kind, amount, reference, resource, metadata = {}) {
    db.prepare('INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,resource_id,metadata,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, kind, amount, reference, resource || null, JSON.stringify(metadata), stamp());
  }
  // freeWeekOnly: the organizer confirmed this action without a fee (the free week, or a resume inside
  // an hour already paid). If it would now be charged, refuse instead of charging a fee they have not
  // been shown; the app then confirms the fee and sends it again.
  function debit(id, amount, kind, reference, resource, metadata, { freeWeekOnly = false } = {}) {
    ensure(id);
    if (PLUGIN_FEE_KINDS.includes(kind) && coveredByOwnerPlan(id)) {
      journal(id, kind, 0, reference, resource, { ...metadata, owner_waiver: true, waived_cents: amount });
      return;
    }
    const waived = PLUGIN_FEE_KINDS.includes(kind) && onFreeWeek(id);
    if (freeWeekOnly && !waived) fail('This action is no longer free. Confirm its fee to continue.', 409, 'free_week_ended');
    if (waived) {
      journal(id, kind, 0, reference, resource, { ...metadata, free_week: true, waived_cents: amount });
      return;
    }
    const covered = PLUGIN_FEE_KINDS.includes(kind) ? Math.min(amount, feeCredit(id)) : 0;
    if (covered) {
      feeMovement(id, reference, -covered);
      metadata = { ...metadata, fee_credit_cents: covered };
      amount -= covered;
    }
    const result = db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents-? WHERE user_id=? AND balance_cents>=?').run(amount, id, amount);
    if (result.changes !== 1) fail('Insufficient service credits.', 402, 'insufficient_credit');
    journal(id, kind, -amount, reference, resource, metadata);
  }
  function operation(id, k, kind, payload) {
    key(k);
    const old = db.prepare('SELECT * FROM organizer_billing_operations WHERE user_id=? AND idempotency_key=?').get(id, k);
    if (!old) return null;
    if (old.kind !== kind || old.payload !== payload) fail('Idempotency key already used with different details.', 409, 'idempotency_conflict');
    return JSON.parse(old.result_id);
  }
  function record(id, k, kind, payload, result) {
    db.prepare('INSERT INTO organizer_billing_operations VALUES (?,?,?,?,?,?)').run(id, k, kind, payload, JSON.stringify(result), stamp());
    return result;
  }
  const credit = ({ userId, amountCents, reference, actor, transactionId, signed = false }) => transaction(db, () => {
    user(userId); operator(actor);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_CENTS) fail('Amount must be a bounded USD-cent integer.');
    if (typeof reference !== 'string' || !reference.trim() || reference.trim().length > 160) fail('A receipt reference of 1–160 characters is required.');
    const receipt = reference.trim(), ref = `topup:${receipt}`;
    if (!claimTopup(db, { account: `organizer:${userId}`, userId, amountCents, ledgerReference: ref, reference: receipt, transactionId, signed,
      createdAt: stamp(), conflict: 'Receipt already used with different details.' })) return account(userId);
    ensure(userId);
    if (balance(userId) > MAX_CENTS - amountCents) fail('Service-credit balance limit exceeded.');
    db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents+? WHERE user_id=?').run(amountCents, userId);
    journal(userId, 'credit_topup', amountCents, ref, null, { actor, receipt, ...(transactionId ? { transactionId } : {}) });
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(String(actor), 'organizer_credit_topup', JSON.stringify({ userId, amountCents, reference: receipt }));
    return account(userId);
  });
  const getCreditRefund = (requestId) => db.prepare('SELECT request_id,user_id,original_reference,amount_cents,status,external_reference,reason,created_at FROM organizer_billing_refunds WHERE request_id=?').get(key(requestId)) || null;
  const listCreditRefunds = ({ userId } = {}) => userId == null
    ? db.prepare('SELECT request_id,user_id,original_reference,amount_cents,status,external_reference,reason,created_at FROM organizer_billing_refunds ORDER BY created_at DESC,request_id DESC LIMIT 100').all()
    : db.prepare('SELECT request_id,user_id,original_reference,amount_cents,status,external_reference,reason,created_at FROM organizer_billing_refunds WHERE user_id=? ORDER BY created_at DESC,request_id DESC LIMIT 100').all(uid(userId));
  const reserveCreditRefund = ({ userId, originalReference, amountCents, requestId, actor, reason }) => transaction(db, () => {
    existingUser(userId); operator(actor); requestId = key(requestId); originalReference = boundedText(originalReference, 'originalReference'); reason = boundedText(reason, 'reason', 1000);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0 || amountCents > MAX_CENTS) fail('Amount must be a bounded USD-cent integer.');
    const existing = db.prepare('SELECT * FROM organizer_billing_refunds WHERE request_id=?').get(requestId);
    if (existing) {
      if (existing.user_id !== userId || existing.original_reference !== originalReference || existing.amount_cents !== amountCents || existing.actor_id !== actor || existing.reason !== reason) fail('Refund request already used with different details.', 409, 'refund_conflict');
      return getCreditRefund(requestId);
    }
    const source = db.prepare("SELECT * FROM organizer_billing_ledger WHERE reference=? AND user_id=? AND kind='credit_topup'").get(`topup:${originalReference}`, userId);
    if (!source) fail('Original service-credit topup not found for this user.', 409, 'refund_source_invalid');
    const allocated = db.prepare("SELECT COALESCE(SUM(amount_cents),0) total FROM organizer_billing_refunds WHERE original_ledger_id=? AND status IN ('reserved','paid')").get(source.id).total;
    if (allocated + amountCents > source.amount_cents) fail('Original topup has no remaining refundable value.', 409, 'refund_source_exhausted');
    if (amountCents > balance(userId) - serviceOnlyCents(db,userId))
      fail('Insufficient paid service credits. Coupons and promotions cannot be refunded.',402,'insufficient_credit');
    const debitResult = db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents-? WHERE user_id=? AND balance_cents>=?').run(amountCents, userId, amountCents);
    if (debitResult.changes !== 1) fail('Insufficient service credits.', 402, 'insufficient_credit');
    db.prepare("INSERT INTO organizer_billing_refunds VALUES (?,?,?,?,?,'reserved',NULL,?,?,NULL,?,?)").run(requestId, userId, originalReference, source.id, amountCents, reason, actor, stamp(), stamp());
    journal(userId, 'credit_refund_reserved', -amountCents, `credit-refund:${requestId}:reserve`, originalReference, { actor, requestId, originalReference, reason });
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(String(actor), 'organizer_credit_refund_reserved', JSON.stringify({ requestId, userId, originalReference, amountCents, reason }));
    return getCreditRefund(requestId);
  });
  const markCreditRefundPaid = ({ requestId, externalReference, actor }) => transaction(db, () => {
    operator(actor); requestId = key(requestId); externalReference = boundedText(externalReference, 'externalReference');
    const row = db.prepare('SELECT * FROM organizer_billing_refunds WHERE request_id=?').get(requestId);
    if (!row) fail('Refund request not found.', 404, 'refund_not_found');
    if (row.status === 'paid') {
      if (row.external_reference !== externalReference) fail('Paid refund details cannot be changed.', 409, 'refund_conflict');
      return getCreditRefund(requestId);
    }
    if (row.status !== 'reserved') fail('Only a reserved refund can be marked paid.', 409, 'refund_state');
    if (db.prepare('SELECT 1 FROM organizer_billing_refunds WHERE external_reference=? AND request_id<>?').get(externalReference, requestId)) fail('External refund reference is already used.', 409, 'external_refund_conflict');
    db.prepare("UPDATE organizer_billing_refunds SET status='paid',external_reference=?,updated_at=? WHERE request_id=?").run(externalReference, stamp(), requestId);
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(String(actor), 'organizer_credit_refund_paid', JSON.stringify({ requestId, externalReference }));
    return getCreditRefund(requestId);
  });
  const cancelCreditRefund = ({ requestId, actor, reason }) => transaction(db, () => {
    operator(actor); requestId = key(requestId); reason = boundedText(reason, 'reason', 1000);
    const row = db.prepare('SELECT * FROM organizer_billing_refunds WHERE request_id=?').get(requestId);
    if (!row) fail('Refund request not found.', 404, 'refund_not_found');
    if (row.status === 'cancelled') {
      if (row.cancelled_reason !== reason) fail('Cancelled refund details cannot be changed.', 409, 'refund_conflict');
      return getCreditRefund(requestId);
    }
    if (row.status !== 'reserved') fail('Only a reserved refund can be cancelled.', 409, 'refund_state');
    ensure(row.user_id);
    if (balance(row.user_id) > MAX_CENTS - row.amount_cents) fail('Service-credit balance limit exceeded.');
    db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents+? WHERE user_id=?').run(row.amount_cents, row.user_id);
    db.prepare("UPDATE organizer_billing_refunds SET status='cancelled',cancelled_reason=?,updated_at=? WHERE request_id=?").run(reason, stamp(), requestId);
    journal(row.user_id, 'credit_refund_cancelled', row.amount_cents, `credit-refund:${requestId}:cancel`, row.original_reference, { actor, requestId, reason });
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(String(actor), 'organizer_credit_refund_cancelled', JSON.stringify({ requestId, reason }));
    return getCreditRefund(requestId);
  });
  function renewalAudit(userId, reason) {
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)')
      .run(String(userId), 'organizer_auto_renew', JSON.stringify({ userId, reason, priceCents: ORGANIZER_TARIFFS.membership }));
  }
  function stopRenewal(userId, reason) {
    db.prepare('DELETE FROM organizer_auto_renewals WHERE user_id=?').run(userId);
    renewalAudit(userId, reason);
  }
  const setAutoRenew = ({ userId, enabled: optIn, priceCents }) => transaction(db, () => {
    enabled(); user(userId);
    if (typeof optIn !== 'boolean') fail('Choose whether to renew.');
    if (optIn) {
      rejectCoveredPurchase(userId);
      const membership = requireMembership(userId, 'organizer');
      if (priceCents !== ORGANIZER_TARIFFS.membership) fail('Refresh to confirm the current monthly price.', 409);
      db.prepare(`INSERT INTO organizer_auto_renewals VALUES (?,?,?) ON CONFLICT(user_id)
        DO UPDATE SET due_at=excluded.due_at,price_cents=excluded.price_cents`).run(userId, membership.expires_at, priceCents);
      renewalAudit(userId, 'enabled');
    } else stopRenewal(userId, 'cancelled');
    return { enabled: optIn };
  });

  // A renewal plan is consent to one debit at the end of the paid term it was given for. It lapses
  // with that term: a day after the due date, or once the membership, due date or price differ.
  const organizerMember = (userId) => db.prepare("SELECT * FROM organizer_billing_memberships WHERE user_id=? AND role='organizer'").get(userId);
  const renewalAuthorized = (plan, member) => activeUser(plan.user_id) && Boolean(member?.active) && member.expires_at === plan.due_at &&
    plan.price_cents === ORGANIZER_TARIFFS.membership && !(now() - Date.parse(plan.due_at) > 24 * HOUR);

  // Called under the billing lock. A grant failure must abort the entire transaction.
  function renewOrganizerIfDue(userId) {
    // Recheck consent and prepaid expiry under the same lock as the debit.
    const plan = db.prepare('SELECT * FROM organizer_auto_renewals WHERE user_id=? AND due_at<=?').get(userId, stamp());
    if (!plan) return;
    if (coveredByOwnerPlan(userId)) return stopRenewal(userId, 'owner_covered');
    if (!renewalAuthorized(plan, organizerMember(userId))) return stopRenewal(userId, 'authorization_expired');
    if (balance(userId) < plan.price_cents) return stopRenewal(userId, 'insufficient_credit');
    subscribe({ userId, role: 'organizer', idempotencyKey: 'auto-renew:' + randomUUID() });
    renewalAudit(userId, 'renewed');
  }

  function renewDue() {
    if (mode !== 'enforce') return;
    const due = db.prepare('SELECT user_id FROM organizer_auto_renewals WHERE due_at<=? ORDER BY due_at LIMIT 100').all(stamp());
    for (const { user_id: userId } of due) {
      try {
        transaction(db, () => renewOrganizerIfDue(userId));
      } catch (error) {
        console.error('Organizer renewal rolled back', userId, error);
      }
    }
  }

  const startFreeWeek = ({ userId }) => transaction(db, () => {
    enabled(); user(userId);
    rejectCoveredPurchase(userId);
    if (freeWeekRow(userId)) fail('Your free week has already been used.', 409, 'free_week_used');
    if (!freeWeek(userId).remaining) fail(`All ${ORGANIZER_FREE_WEEK.limit} free weeks have been claimed.`, 409, 'free_week_sold_out');
    const startedAt = stamp(), expiresAt = new Date(now() + ORGANIZER_FREE_WEEK.days * 24 * HOUR).toISOString();
    db.prepare('INSERT INTO organizer_free_weeks VALUES (?,?,?)').run(userId, startedAt, expiresAt);
    // The week moves a renewal that is still authorized to its end. It must not revive one whose
    // term lapsed while the renewal worker was not running: that consent ended with the paid month.
    const plan = db.prepare('SELECT * FROM organizer_auto_renewals WHERE user_id=?').get(userId);
    if (plan && !renewalAuthorized(plan, organizerMember(userId))) stopRenewal(userId, 'authorization_expired');
    const wasOrganizer = access(userId, 'organizer').active;
    for (const role of ['organizer', 'contributor']) {
      const membership = access(userId, role);
      // A paid month that would end during the free week runs on until the week ends, and renewal waits for it.
      if (membership.active && Date.parse(membership.expires_at) >= Date.parse(expiresAt)) continue;
      db.prepare('INSERT INTO organizer_billing_memberships VALUES (?,?,1,?) ON CONFLICT(user_id,role) DO UPDATE SET active=1,expires_at=excluded.expires_at').run(userId, role, expiresAt);
      if (role === 'organizer') db.prepare('UPDATE organizer_auto_renewals SET due_at=? WHERE user_id=?').run(expiresAt, userId);
    }
    if (!wasOrganizer && onOrganizerMembership) onOrganizerMembership({ organizerId: userId, reference: `free-week:${userId}`, availableAt: startedAt, freeWeek: true });
    db.prepare('INSERT INTO audit_log (actor,action,detail) VALUES (?,?,?)').run(String(userId), 'organizer_free_week_started', JSON.stringify({ expires_at: expiresAt }));
    return freeWeek(userId);
  });
  const subscribe = ({ userId, role, idempotencyKey: k }) => transaction(db, () => {
    enabled(); user(userId);
    if (!['organizer', 'contributor'].includes(role)) fail('Invalid membership role.');
    const old = operation(userId, k, 'subscribe', role);
    if (old) return old;
    rejectCoveredPurchase(userId);
    const current = access(userId, role);
    const firstPurchase = (!current.active || onFreeWeek(userId)) && !db.prepare(`SELECT 1 FROM organizer_billing_ledger
      WHERE user_id=? AND kind='membership' AND json_extract(metadata,'$.role')=? LIMIT 1`).get(userId,role);
    const periodStart = current.active ? Date.parse(current.expires_at) : now();
    const expires_at = nextMonth(periodStart);
    debit(userId, ORGANIZER_TARIFFS.membership, 'membership', `membership:${userId}:${k}`, null, { role });
    db.prepare('INSERT INTO organizer_billing_memberships VALUES (?,?,1,?) ON CONFLICT(user_id,role) DO UPDATE SET active=1,expires_at=excluded.expires_at').run(userId, role, expires_at);
    if (role === 'organizer') db.prepare('UPDATE organizer_auto_renewals SET due_at=? WHERE user_id=?').run(expires_at, userId);
    if (role === 'organizer' && onOrganizerMembership) onOrganizerMembership({ organizerId: userId, reference: `membership:${userId}:${k}`, availableAt: new Date(periodStart).toISOString() });
    if (firstPurchase) {
      db.prepare('INSERT OR IGNORE INTO welcome_coupons VALUES (?,?,?,?,NULL)')
        .run(userId,role,300,new Date(now()+30*24*HOUR).toISOString());
    }
    return record(userId, k, 'subscribe', role, { role, expires_at });
  });
  function squeeze3dAccount(id) {
    user(id);
    const row = db.prepare('SELECT plan,expires_at FROM squeeze_3d_entitlements WHERE user_id=?').get(id);
    const week = onFreeWeek(id) ? freeWeekRow(id) : null;
    // The free week covers 3D Card Squeeze too, unless a purchase already lasts longer.
    const weekCovers = !!week && row?.plan !== 'lifetime' && !(Date.parse(row?.expires_at) >= Date.parse(week.expires_at));
    const entitlement = weekCovers ? { active: true, plan: 'free_week', expires_at: week.expires_at }
      : row ? { active: row.plan === 'lifetime' || Date.parse(row.expires_at) > now(), plan: row.plan, expires_at: row.expires_at }
        : { active: false, plan: null, expires_at: null };
    return {
      mode,
      purchases_enabled: mode === 'enforce',
      product: { id: 'squeeze-3d', prices: { monthly_cents: SQUEEZE_3D_PRICES.monthly, lifetime_cents: SQUEEZE_3D_PRICES.lifetime } },
      entitlement: coveredByOwnerPlan(id) ? { active:true, plan:'lifetime', expires_at:null, owner_waiver:true } : entitlement,
      service_credit_balance_cents: balance(id),
    };
  }
  const purchaseSqueeze3d = ({ userId, plan, idempotencyKey: k }) => transaction(db, () => {
    enabled(); user(userId);
    if (typeof plan !== 'string' || !Object.hasOwn(SQUEEZE_3D_PRICES, plan)) fail('Plan must be monthly or lifetime.');
    const old = operation(userId, k, 'squeeze_3d_purchase', plan);
    if (old) return old;
    rejectCoveredPurchase(userId);
    const current = squeeze3dAccount(userId).entitlement;
    if (current.plan === 'lifetime') fail('Lifetime access is already active.', 409, 'already_lifetime');
    const expires_at = plan === 'lifetime' ? null : nextMonth(current.active ? Date.parse(current.expires_at) : now());
    debit(userId, SQUEEZE_3D_PRICES[plan], 'squeeze_3d', `squeeze-3d:${userId}:${k}`, 'squeeze-3d', { plan });
    db.prepare(`INSERT INTO squeeze_3d_entitlements(user_id,plan,expires_at,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id) DO UPDATE SET plan=excluded.plan,expires_at=excluded.expires_at,updated_at=excluded.updated_at`).run(userId, plan, expires_at, stamp());
    return record(userId, k, 'squeeze_3d_purchase', plan, { plan, entitlement: squeeze3dAccount(userId).entitlement });
  });
  function replay(userId, k, payload) {
    if (mode !== 'enforce') return null;
    user(userId); key(k);
    const old = db.prepare('SELECT * FROM organizer_billing_operations WHERE user_id=? AND idempotency_key=?').get(userId, k);
    if (!old) return null;
    if (!old.kind.startsWith('setup:') || old.payload !== String(payload)) fail('Idempotency key already used with different details.', 409, 'idempotency_conflict');
    return JSON.parse(old.result_id);
  }
  function setup({ userId, kind, idempotencyKey: k, resourceId, payload = '', create, freeWeekOnly }) {
    if (mode !== 'enforce') return create();
    return transaction(db, () => {
      user(userId);
      if (!['cash', 'spin', 'tournament'].includes(kind)) fail('Invalid setup kind.');
      const details = String(payload || kind), action = `setup:${kind}`;
      const old = operation(userId, k, action, details);
      if (old) return old;
      requireMembership(userId, 'organizer');
      debit(userId, ORGANIZER_TARIFFS[`${kind}_setup`], 'setup', `setup:${userId}:${k}`, resourceId, { kind }, { freeWeekOnly });
      const result = create();
      if (!result?.id) fail('Resource creation failed.');
      return record(userId, k, action, details, { id: result.id });
    });
  }
  /**
   * A tournament cancelled before it started costs its organizer nothing to have created: the setup fee
   * goes back once, to the balances it was taken from. Returns the cents given back.
   */
  function refundTournamentSetup({ userId, tournamentId }) {
    return transaction(db, () => {
      const paid = db.prepare(`SELECT reference,amount_cents,metadata FROM organizer_billing_ledger
        WHERE user_id=? AND kind='setup' AND resource_id=? AND json_extract(metadata,'$.kind')='tournament'`).get(uid(userId), tournamentId);
      if (!paid) return 0;
      const reference = `refund:${paid.reference}`;
      if (db.prepare('SELECT 1 FROM organizer_billing_ledger WHERE reference=?').get(reference)) return 0;
      const allowance = JSON.parse(paid.metadata).fee_credit_cents || 0, credits = -paid.amount_cents;
      if (!allowance && !credits) return 0; // a free week or owner access: nothing was paid
      if (allowance) feeMovement(userId, reference, allowance);
      db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents+? WHERE user_id=?').run(credits, userId);
      journal(userId, 'setup_refund', credits, reference, tournamentId, { kind: 'tournament', ...(allowance ? { fee_credit_cents: allowance } : {}) });
      return allowance + credits - takeBackRefundedEntries(userId, paid.reference);
    });
  }
  /**
   * A club entry may have been refunded while its credits were spent on this fee, so they could not be
   * taken back then. Now that the fee returns them, they go. Returns the cents taken back.
   */
  function takeBackRefundedEntries(userId, setupReference) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='club_entry_refunds'").get()) return 0;
    let taken = 0;
    const bonuses = houseGrants(userId);
    for (const [orderId, used] of bonuses.spentOn.get(setupReference) ?? []) {
      if (!db.prepare('SELECT 1 FROM club_entry_refunds WHERE order_id=?').get(orderId)) continue;
      const cents = Math.min(used, bonuses.owed(orderId), serviceOnlyCents(db, userId));
      if (cents > 0) { takeBackHouse(userId, orderId, cents, `:${setupReference}`); taken += cents; }
    }
    const credits = entryFeeGrants(userId);
    for (const [entry, used] of credits.spentOn.get(setupReference) ?? []) {
      if (!db.prepare('SELECT 1 FROM club_entry_refunds r JOIN club_entry_orders o ON o.id=r.order_id WHERE o.reference=?').get(entry)) continue;
      const cents = Math.min(used, credits.owed(entry));
      if (cents > 0) { feeMovement(userId, `entry-refund:${entry}:${setupReference}`, -cents); taken += cents; }
    }
    return taken;
  }
  /** Fee credits from club entries, by the entry's reference. */
  function entryFeeGrants(id) {
    const rows = db.prepare('SELECT reference,amount_cents FROM organizer_fee_credit_movements WHERE user_id=? ORDER BY rowid').all(id);
    return replayGrants(rows.map(({ reference, amount_cents: cents }) => {
      if (reference.startsWith('entry:')) return { grant: reference.slice('entry:'.length), cents };
      if (reference.startsWith('entry-refund:')) return { takeBack: reference.slice('entry-refund:'.length).replace(/:setup:.*$/, ''), cents: -cents };
      if (cents > 0) return { restore: reference.replace(/^refund:/, '') };
      return { spend: reference, cents: -cents };
    }));
  }
  function cashSession(userId, tableId) {
    uid(userId);
    return db.prepare('SELECT * FROM organizer_cash_sessions WHERE user_id=? AND table_id=?').get(userId, tableId) || null;
  }
  const startCash = ({ userId, tableId, idempotencyKey: k, freeWeekOnly }) => transaction(db, () => {
    enabled(); user(userId);
    const old = operation(userId, k, 'cash_start', tableId);
    if (old) return old;
    requireMembership(userId, 'organizer');
    const session = cashSession(userId, tableId), time = now();
    if (session && Date.parse(session.paid_until) > time) {
      db.prepare('UPDATE organizer_cash_sessions SET active=1 WHERE user_id=? AND table_id=?').run(userId, tableId);
    } else {
      chargeCashHour(userId, `cash:${userId}:${k}`, tableId, { freeWeekOnly });
      const paid = new Date(time + HOUR).toISOString();
      db.prepare('INSERT INTO organizer_cash_sessions VALUES (?,?,1,?,?,?) ON CONFLICT(table_id) DO UPDATE SET user_id=excluded.user_id,active=1,paid_until=excluded.paid_until,next_charge_at=excluded.next_charge_at,started_at=excluded.started_at').run(userId, tableId, paid, paid, stamp());
    }
    return record(userId, k, 'cash_start', tableId, cashSession(userId, tableId));
  });
  const stopCash = ({ userId, tableId }) => transaction(db, () => {
    uid(userId);
    db.prepare('UPDATE organizer_cash_sessions SET active=0 WHERE user_id=? AND table_id=?').run(userId, tableId);
    return cashSession(userId, tableId);
  });
  function renew(session, time) {
    if (!session?.active) return false;
    const paid = Date.parse(session.paid_until);
    if (!access(session.user_id, 'organizer').active) renewOrganizerIfDue(session.user_id);
    const eligible = activeUser(session.user_id) && access(session.user_id, 'organizer').active;
    if (!eligible || !Number.isFinite(paid) || time - paid >= HOUR || (paid <= time && !canPayCashHour(session.user_id))) {
      db.prepare('UPDATE organizer_cash_sessions SET active=0 WHERE table_id=?').run(session.table_id);
      return false;
    }
    if (paid > time) return true;
    chargeCashHour(session.user_id, `cash-boundary:${session.table_id}:${session.paid_until}`, session.table_id);
    const until = new Date(paid + HOUR).toISOString();
    db.prepare('UPDATE organizer_cash_sessions SET paid_until=?,next_charge_at=? WHERE table_id=?').run(until, until, session.table_id);
    return true;
  }
  function tickCash() {
    if (mode !== 'enforce') return;
    transaction(db, () => { for (const session of db.prepare('SELECT * FROM organizer_cash_sessions WHERE active=1 ORDER BY paid_until,table_id').all()) renew(session, now()); });
  }
  function canDeal(tableId) {
    if (mode !== 'enforce') return true;
    return transaction(db, () => renew(db.prepare('SELECT * FROM organizer_cash_sessions WHERE table_id=?').get(tableId), now()));
  }
  const reschedule = ({ userId, kind, resourceId, idempotencyKey: k, startAt, change, freeWeekOnly }) => transaction(db, () => {
    enabled(); user(userId);
    if (!['spin', 'tournament'].includes(kind) || !Number.isFinite(Date.parse(startAt))) fail('Invalid reschedule details.');
    const payload = JSON.stringify({ kind, resourceId, startAt });
    const old = operation(userId, k, 'reschedule', payload);
    if (old) return old;
    requireMembership(userId, 'organizer');
    debit(userId, ORGANIZER_TARIFFS.reschedule, 'reschedule', `reschedule:${userId}:${k}`, resourceId, { kind, startAt }, { freeWeekOnly });
    const result = change();
    if (!result?.id) fail('Reschedule failed.');
    return record(userId, k, 'reschedule', payload, { id: result.id });
  });
  function canStartCashOnFirstDeal({ userId, tableId }) {
    if (mode !== 'enforce') return true;
    if (!activeUser(userId) || !access(userId, 'organizer').active) return false;
    const existing = cashSession(userId, tableId);
    if (existing && Date.parse(existing.paid_until) > now()) return true;
    return canPayCashHour(userId);
  }
  const startCashOnFirstDeal = ({ userId, tableId }) => {
    if (mode !== 'enforce') return { ok: true, charged: false, session: null };
    return transaction(db, () => {
      user(userId);
      renewOrganizerIfDue(userId);
      const membership = access(userId, 'organizer');
      if (!membership.active) return { ok: false, charged: false, code: 'membership_required', session: cashSession(userId, tableId) };
      const existing = cashSession(userId, tableId), time = now();
      if (existing && Date.parse(existing.paid_until) > time) {
        if (!existing.active) db.prepare('UPDATE organizer_cash_sessions SET active=1 WHERE user_id=? AND table_id=?').run(userId, tableId);
        return { ok: true, charged: false, session: cashSession(userId, tableId) };
      }
      const usage = cashUsage(userId);
      if (!canPayCashHour(userId)) {
        return { ok: false, charged: false, code: 'insufficient_credit', session: existing };
      }
      const ref = `cash-first-deal:${tableId}:${time}`;
      chargeCashHour(userId, ref, tableId);
      const paid = new Date(time + HOUR).toISOString();
      db.prepare('INSERT INTO organizer_cash_sessions VALUES (?,?,1,?,?,?) ON CONFLICT(table_id) DO UPDATE SET user_id=excluded.user_id,active=1,paid_until=excluded.paid_until,next_charge_at=excluded.next_charge_at,started_at=excluded.started_at')
        .run(userId, tableId, paid, paid, stamp());
      return { ok: true, charged: true, session: cashSession(userId, tableId) };
    });
  };
  function replayTableEdit({ userId, oldTableId, idempotencyKey: k }) {
    if (mode !== 'enforce' || !k) return null;
    user(userId); key(k);
    const old = db.prepare('SELECT * FROM organizer_billing_operations WHERE user_id=? AND idempotency_key=?').get(userId, k);
    if (!old) return null;
    if (old.kind !== 'table_edit') fail('Idempotency key already used with different details.', 409, 'idempotency_conflict');
    const parsed = JSON.parse(old.payload || '{}');
    if (parsed.oldTableId !== oldTableId) fail('Idempotency key already used with different details.', 409, 'idempotency_conflict');
    return JSON.parse(old.result_id);
  }
  const editCashTable = ({ userId, oldTableId, idempotencyKey: k, payload = '', edit, freeWeekOnly }) => {
    if (mode !== 'enforce') return edit();
    return transaction(db, () => {
      user(userId);
      const details = JSON.stringify({ oldTableId, payload });
      const old = operation(userId, k, 'table_edit', details);
      if (old) return old;
      requireMembership(userId, 'organizer');
      debit(userId, ECOSYSTEM_TARIFFS.table_edit_cents, 'table_edit', `table-edit:${userId}:${k}`, oldTableId, { oldTableId }, { freeWeekOnly });
      db.prepare('UPDATE organizer_cash_sessions SET active=0 WHERE user_id=? AND table_id=?').run(userId, oldTableId);
      const result = edit();
      if (!result?.id || result.id === oldTableId) fail('Table edit must mint a new immutable Table ID.');
      db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)')
        .run(String(userId), 'organizer_cash_table_edited', JSON.stringify({ oldTableId, newTableId: result.id, fee_cents: ECOSYSTEM_TARIFFS.table_edit_cents }));
      return record(userId, k, 'table_edit', details, { oldTableId, id: result.id });
    });
  };
  const chargeTournamentEntrants = ({ userId, tournamentId, entrants }) => {
    if (mode !== 'enforce') return { charged: false, entrants, fee_cents: 0 };
    return transaction(db, () => {
      user(userId);
      const feeCents = tournamentPlayerFeeCents(entrants);
      const ref = `tournament-entrants:${tournamentId}`;
      const existing = db.prepare('SELECT * FROM organizer_billing_ledger WHERE reference=?').get(ref);
      if (existing) {
        const meta = JSON.parse(existing.metadata || '{}');
        return { charged: false, replayed: true, entrants: meta.entrants ?? entrants, fee_cents: meta.total_fee_cents ?? Math.abs(existing.amount_cents) };
      }
      if (feeCents === 0) return { charged: false, entrants: 0, fee_cents: 0 };
      requireMembership(userId, 'organizer');
      const rateCents = entrants >= ECOSYSTEM_TARIFFS.tournament_player_volume_threshold
        ? ECOSYSTEM_TARIFFS.tournament_player_volume_cents
        : ECOSYSTEM_TARIFFS.tournament_player_cents;
      debit(userId, feeCents, 'tournament_entrants', ref, tournamentId, { entrants, rate_cents: rateCents, total_fee_cents: feeCents });
      return { charged: true, replayed: false, entrants, rate_cents: rateCents, fee_cents: feeCents };
    });
  };
  /**
   * What the per-player fee of each event still open for registration would cost if it started with the players
   * it has now, and how much of that the credits at hand would not cover. Events are taken in start order, so
   * credits an earlier event will use are not counted again for a later one.
   */
  const entrantFeeOutlook = (userId) => {
    if (mode !== 'enforce' || process.env.GGPOKER_TOURNAMENT_PLAYER_METERING === 'off' || coveredByOwnerPlan(userId)) return [];
    const week = freeWeekRow(userId);
    let available = balance(userId) + feeCredit(userId);
    return db.prepare("SELECT id,name,start_at,entrants FROM tournaments WHERE owner_id=? AND private=1 AND COALESCE(play_money,0)=0 AND enabled=1 AND status='registering' AND entrants>0 ORDER BY start_at,id").all(userId)
      .filter((event) => !week || Date.parse(event.start_at) >= Date.parse(week.expires_at))
      .map((event) => {
        const fee_cents = tournamentPlayerFeeCents(event.entrants), short_cents = Math.max(0, fee_cents - available);
        available = Math.max(0, available - fee_cents);
        return { id: event.id, name: event.name, start_at: event.start_at, entrants: event.entrants, fee_cents, short_cents };
      });
  };
  /** The free week as anyone may read it before signing up. */
  const freeWeekOffer = () => ({ ...ORGANIZER_FREE_WEEK, remaining: mode !== 'enforce' ? 0
    : Math.max(0, ORGANIZER_FREE_WEEK.limit - db.prepare('SELECT COUNT(*) n FROM organizer_free_weeks').get().n) });
  const chargeTournamentEntry = ({ userId, tournamentId, entryKey, totalEntriesSoFar = 1 }) => {
    if (mode !== 'enforce') return { charged: false, replayed: false, fee_cents: 0 };
    return transaction(db, () => {
      user(userId);
      const ref = `tournament-entry:${tournamentId}:${key(entryKey)}`;
      const existing = db.prepare('SELECT * FROM organizer_billing_ledger WHERE reference=?').get(ref);
      if (existing) {
        const meta = JSON.parse(existing.metadata || '{}');
        return { charged: false, replayed: true, rate_cents: meta.rate_cents ?? Math.abs(existing.amount_cents), fee_cents: Math.abs(existing.amount_cents) };
      }
      requireMembership(userId, 'organizer');
      const count = Math.max(1, Math.floor(Number(totalEntriesSoFar) || 1));
      const rateCents = count >= ECOSYSTEM_TARIFFS.tournament_player_volume_threshold
        ? ECOSYSTEM_TARIFFS.tournament_player_volume_cents
        : ECOSYSTEM_TARIFFS.tournament_player_cents;
      debit(userId, rateCents, 'tournament_entrants', ref, tournamentId, { entry_key: entryKey, entry_number: count, rate_cents: rateCents });
      return { charged: true, replayed: false, rate_cents: rateCents, fee_cents: rateCents };
    });
  };
  function welcome(id) {
    user(id);
    if (mode !== 'enforce') return [];
    return db.prepare('SELECT role, amount_cents, expires_at FROM welcome_coupons WHERE user_id=? AND claimed_at IS NULL AND expires_at>?').all(id,stamp());
  }
  const claimWelcome = (id,role) => transaction(db, () => {
    user(id); enabled();
    if (!['organizer','contributor'].includes(role)) fail('Invalid membership role.');
    const ts = stamp();
    const row = db.prepare(`UPDATE welcome_coupons SET claimed_at=? WHERE user_id=? AND role=?
      AND claimed_at IS NULL AND expires_at>? RETURNING amount_cents`).get(ts,id,role,ts);
    if (!row) fail('Welcome Coupon expired or already used.',409);
    addCredits(id,row.amount_cents,'welcome:' + id + ':' + role,'welcome_credit');
    return {amountCents:row.amount_cents};
  });
  function promoCode(raw) {
    const code = boundedText(raw,'Coupon code',32).toUpperCase();
    if (!/^[A-F0-9]{32}$/.test(code)) fail('Invalid promotional code.');
    return code;
  }
  function listPromos(actor) {
    operator(actor);
    return db.prepare(`SELECT p.*, (SELECT count(*) FROM credit_promo_claims c WHERE c.code=p.code) AS claimed
      FROM credit_promotions p ORDER BY p.created_at DESC`).all();
  }
  function auditPromo(actor, action, detail) {
    db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(String(actor),action,JSON.stringify(detail));
  }
  const createPromo = (actor,{code:raw,audience,amountCents,limit,expiresAt}) => transaction(db, () => {
    operator(actor); enabled();
    const code = promoCode(raw);
    if (!['organizer','creator','both'].includes(audience)) fail('Invalid audience.');
    if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(amountCents) || amountCents < 1 ||
        amountCents > Math.floor(MAX_CENTS / limit)) fail('Invalid credit amount or redemption limit.');
    if (typeof expiresAt !== 'string' || !(Date.parse(expiresAt)>now())) fail('Choose a future expiry.');
    const result = db.prepare('INSERT OR IGNORE INTO credit_promotions VALUES (?,?,?,?,?,?,?,NULL)')
      .run(code,audience,amountCents,limit,new Date(expiresAt).toISOString(),actor,stamp());
    if (!result.changes) fail('Code already exists. Refresh the campaign list.',409);
    auditPromo(actor,'credit_promotion_created',{suffix:code.slice(-8),audience,amountCents,limit,expiresAt});
    return {code};
  });
  const stopPromo = (actor,raw) => transaction(db, () => {
    operator(actor);
    const code = promoCode(raw);
    const result = db.prepare('UPDATE credit_promotions SET stopped_at=? WHERE code=? AND stopped_at IS NULL').run(stamp(),code);
    if (!result.changes) fail('Promotion unavailable.',409);
    auditPromo(actor,'credit_promotion_stopped',{suffix:code.slice(-8)});
    return {stopped:true};
  });
  const claimPromo = (id,raw) => transaction(db, () => {
    user(id); enabled();
    const code = promoCode(raw);
    const promo = db.prepare('SELECT * FROM credit_promotions WHERE code=?').get(code);
    if (!promo || promo.stopped_at || Date.parse(promo.expires_at)<=now()) fail('Invalid or inactive code.',409);
    const eligible = (promo.audience !== 'creator' && access(id,'organizer').active) ||
      (promo.audience !== 'organizer' && access(id,'contributor').active);
    if (!eligible) fail('An active membership matching this promotion is required.',403);
    if (db.prepare('SELECT 1 FROM credit_promo_claims WHERE code=? AND user_id=?').get(code,id))
      fail('Already redeemed. Check your credit history.',409);
    if (db.prepare('SELECT count(*) AS n FROM credit_promo_claims WHERE code=?').get(code).n >= promo.claim_limit)
      fail('Redemption limit reached.',409);
    const claim = db.prepare('INSERT INTO credit_promo_claims(code,user_id,claimed_at) VALUES (?,?,?)').run(code,id,stamp());
    addCredits(id,promo.amount_cents,'promo:' + claim.lastInsertRowid,'promotional_credit');
    return {amountCents:promo.amount_cents};
  });
  /** A player's first paid entry earns its organizer the platform's share of it, never more: a larger bonus could be farmed. */
  function grantHouse({ organizerId, playerId, orderId, platformShareCents }) {
    const cents = Math.min(FIRST_ENTRY_BONUS_MAX_CENTS, platformShareCents);
    if (mode === 'enforce' && cents > 0) addCredits(organizerId,cents,'first-paid-entry:' + uid(playerId),'house_credit',orderId);
  }
  /** First-entry bonuses, by order: each service charge uses the bonuses held at that moment first. */
  function houseGrants(id) {
    const rows = [];
    for (const { kind, amount_cents, reference, resource_id } of db.prepare('SELECT kind,amount_cents,reference,resource_id FROM organizer_billing_ledger WHERE user_id=? ORDER BY id').iterate(id)) {
      if (kind === 'house_credit') rows.push({ grant: resource_id, cents: amount_cents });
      else if (kind === 'house_credit_reversed') rows.push({ takeBack: resource_id, cents: -amount_cents });
      // A returned setup fee returns the bonus that paid for it, so a refunded entry can still take it back.
      else if (kind === 'setup_refund') rows.push({ restore: reference.replace(/^refund:/,'') });
      else if (amount_cents < 0 && !['chip_pack','credit_refund_reserved'].includes(kind)) rows.push({ spend: reference, cents: -amount_cents });
    }
    return replayGrants(rows);
  }
  function takeBackHouse(organizerId, orderId, cents, suffix = '') {
    const { reference } = db.prepare("SELECT reference FROM organizer_billing_ledger WHERE user_id=? AND kind='house_credit' AND resource_id=?").get(organizerId, orderId);
    db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents-? WHERE user_id=?').run(cents, organizerId);
    journal(organizerId, 'house_credit_reversed', -cents, `${reference}:reversed${suffix}`, orderId);
  }
  /** Take back what is left of an entry's own bonus after a refund, but no other credit, such as another entry's bonus or a later coupon. Returns what was taken. */
  function reverseHouse({ organizerId, orderId }) {
    if (!db.isTransaction) fail('Invalid entry bonus reversal.');
    const bonus = db.prepare("SELECT amount_cents FROM organizer_billing_ledger WHERE user_id=? AND kind='house_credit' AND resource_id=?").get(organizerId,orderId);
    if (!bonus) return 0;
    const cents = Math.min(bonus.amount_cents, houseGrants(organizerId).left.get(orderId) ?? 0, serviceOnlyCents(db,organizerId));
    if (cents > 0) takeBackHouse(organizerId, orderId, cents);
    return cents;
  }
  function redeemCredit(id, cents, reference) {
    addCredits(id,cents,reference,'coupon_credit');
  }
  function addCredits(id, cents, reference, kind, resource = null) {
    enabled();
    user(id);
    if (!db.isTransaction || !Number.isSafeInteger(cents) || cents <= 0 || balance(id) > MAX_CENTS - cents)
      fail('Cannot add this coupon to your credit balance.');
    ensure(id);
    db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents+? WHERE user_id=?').run(cents,id);
    journal(id, kind, cents, reference, resource);
  }
  function wallet(id, before) {
    user(id);
    const cursor = before === null ? Number.MAX_SAFE_INTEGER : Number(before);
    if (!Number.isSafeInteger(cursor) || cursor <= 0) fail('Invalid history cursor.');
    const entries = db.prepare(`SELECT id,kind,amount_cents,created_at,
      CASE WHEN kind='membership' THEN json_extract(metadata,'$.role')
           WHEN kind='welcome_credit' AND reference='welcome:'||user_id||':organizer' THEN 'organizer'
           WHEN kind='welcome_credit' AND reference='welcome:'||user_id||':contributor' THEN 'contributor'
      END AS role
      FROM organizer_billing_ledger WHERE user_id=? AND id<? AND amount_cents<>0 ORDER BY id DESC LIMIT 21`).all(id,cursor);
    return { balance_cents:balance(id), entries:entries.slice(0,20), more:entries.length>20 };
  }
  function history(id) {
    user(id);
    return db.prepare('SELECT * FROM organizer_billing_ledger WHERE user_id=? ORDER BY id DESC LIMIT 100').all(id);
  }
  return { startFreeWeek, grantHouse, reverseHouse, welcome, claimWelcome, createPromo, listPromos, claimPromo, stopPromo, wallet, redeemCredit, membershipActive: (id, role) => access(id, role).active, grantEntryFeeCredit, reverseEntryFeeCredit, refundTournamentSetup, mode, tariffs: ORGANIZER_TARIFFS, ecosystemTariffs: ECOSYSTEM_TARIFFS, account, credit, reserveCreditRefund, markCreditRefundPaid, cancelCreditRefund, getCreditRefund, listCreditRefunds, setAutoRenew, renewDue, subscribe, squeeze3dAccount, purchaseSqueeze3d, requireMembership, setup, replay, replayTableEdit, cashSession, startCash, canStartCashOnFirstDeal, startCashOnFirstDeal, editCashTable, chargeTournamentEntrants, chargeTournamentEntry, entrantFeeOutlook, freeWeekOffer, stopCash, tickCash, canDeal, reschedule, history };
}
