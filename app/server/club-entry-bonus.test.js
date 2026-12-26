// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createClubEntryLedger } from './club-entry-ledger.js';
import { refundClubEntry } from './club-entry-refund.js';

const HOST = 2, PUBLISHER = 4, FIRST_PLAYER = 10;

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`PRAGMA foreign_keys=ON;
    CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,avatar TEXT,country TEXT,is_admin INTEGER DEFAULT 0,banned INTEGER DEFAULT 0,deleted_at TEXT);
    INSERT INTO users(id,login,nick,is_admin) VALUES(1,'admin','Admin',1),(${HOST},'host','Host',0),(${PUBLISHER},'creator','Creator',0);
    CREATE TABLE audit_log(id INTEGER PRIMARY KEY,actor TEXT,action TEXT,detail TEXT,created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE tables(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER,status TEXT,start_at TEXT,entrants INTEGER);
    CREATE TABLE hands(id INTEGER PRIMARY KEY,table_id TEXT,created_at TEXT);
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY,organizer_id INTEGER,kind TEXT,amount INTEGER,created_at TEXT);
    CREATE TABLE club_entry_order_resolutions(order_id TEXT PRIMARY KEY,resolution TEXT,reference TEXT,resolved_at TEXT);
    CREATE TABLE club_payment_reviews(reference TEXT);`);
  let time = Date.parse('2026-12-24T12:00:00Z');
  const now = () => (time += 1);
  const billing = createOrganizerBilling({ db, now, mode: 'enforce' });
  const clubs = createOrganizerClubs({ db, now });
  db.exec(`INSERT INTO organizer_billing_memberships VALUES(${HOST},'organizer',1,'2099-01-01');
    INSERT INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(${HOST},'Club','',25,'','')`);
  const ledger = createClubEntryLedger({ db, clubs, grantHouse: billing.grantHouse, grantCredit: billing.redeemCredit,
    grantBonus: billing.grantEntryFeeCredit, publisherUserId: PUBLISHER, merchantId: 'merchant', now });
  let n = 0;
  return {
    db, billing,
    pay(userId, fee) {
      const id = ++n;
      db.prepare('INSERT OR IGNORE INTO users(id,login,nick) VALUES(?,?,?)').run(userId, `player${userId}`, `Player ${userId}`);
      db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=?').run(fee);
      const order = ledger.create({ organizerId: HOST, userId, quotedFeeCents: fee, paymentLinkId: `link-${id}`, idempotencyKey: `key-${id}` });
      ledger.settle({ orderId: order.id, providerOrderId: `pay-${id}`, transactionId: `0xpayment-${id}`, network: 'bnb', token: 'USDT',
        amountBaseUnits: String(BigInt(fee) * 10n ** 16n), paidAt: order.createdAt });
      return order;
    },
    refund: (order, amountCents) => refundClubEntry({ db, clubs, billing, orderId: order.id, amountCents, reference: `0xrefund-${order.id}`, reason: 'Player asked', actor: 'admin', now }),
    balance: () => billing.account(HOST).balance_cents,
    feeCredit: () => billing.account(HOST).fee_credit_cents,
    spend(cents) {
      db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents-? WHERE user_id=?').run(cents, HOST);
      db.prepare("INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,created_at) VALUES(?,'setup',?,?,'')").run(HOST, -cents, `spend-${++n}`);
    },
    topUp(cents) {
      db.prepare('UPDATE organizer_billing_accounts SET balance_cents=balance_cents+? WHERE user_id=?').run(cents, HOST);
      db.prepare("INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,created_at) VALUES(?,'credit_topup',?,?,'')").run(HOST, cents, `topup-${++n}`);
    },
  };
}

for (const fee of [25, 100, 500, 10_000]) {
  test(`paying your own $${(fee / 100).toFixed(2)} club entry from new accounts never earns more than it costs`, () => {
    const f = fixture();
    const players = 9;
    for (let i = 0; i < players; i++) f.pay(FIRST_PLAYER + i, fee);
    assert.ok(f.balance() > 0, 'a real first entry still earns a bonus');
    assert.ok(f.balance() + f.feeCredit() < players * fee, `earned ${f.balance() + f.feeCredit()} for ${players * fee}`);
  });
}

test('the first-entry bonus is the platform share of the entry, up to $1', () => {
  for (const [fee, bonus] of [[25, 5], [100, 20], [500, 100], [10_000, 100]]) {
    const f = fixture();
    f.pay(FIRST_PLAYER, fee);
    assert.equal(f.balance(), bonus, `fee ${fee}`);
  }
});

test('refunding the entry takes its bonus back, once', () => {
  const f = fixture();
  const order = f.pay(FIRST_PLAYER, 500);
  const other = f.pay(FIRST_PLAYER + 1, 500);
  assert.equal(f.balance(), 200);
  f.refund(order, 500);
  assert.equal(f.balance(), 100);
  f.refund(order, 500);
  assert.equal(f.balance(), 100);
  f.pay(FIRST_PLAYER, 500);
  assert.equal(f.balance(), 100, 'paying again after a refund earns no second bonus');
  f.refund(other, 500);
  assert.equal(f.balance(), 0);
});

test('a refund never takes credit the organizer paid for', () => {
  const f = fixture();
  const order = f.pay(FIRST_PLAYER, 500);
  f.spend(70);
  f.topUp(1000);
  f.refund(order, 500);
  assert.equal(f.balance(), 1000, 'only the 30 cents of bonus still unspent are taken back');
});

test('one charge uses up one bonus, not every bonus before it', () => {
  const f = fixture();
  const orders = [f.pay(FIRST_PLAYER, 500), f.pay(FIRST_PLAYER + 1, 500)];
  f.spend(100);
  for (const order of orders) f.refund(order, 500);
  assert.equal(f.balance(), 0, 'both entries were refunded, so the unspent bonus goes back');
});

test('a bonus earned after a charge is still taken back in full', () => {
  const f = fixture();
  const spent = f.pay(FIRST_PLAYER, 500);
  f.spend(100);
  const later = f.pay(FIRST_PLAYER + 1, 500);
  f.topUp(300);
  f.refund(later, 500);
  assert.equal(f.balance(), 300);
  f.refund(spent, 500);
  assert.equal(f.balance(), 300);
});

test('a refund never takes a coupon the organizer redeemed after spending the bonus', () => {
  const f = fixture();
  const order = f.pay(FIRST_PLAYER, 500);
  f.spend(100);
  f.db.exec('BEGIN');
  f.billing.redeemCredit(HOST, 500, 'coupon:test');
  f.db.exec('COMMIT');
  f.refund(order, 500);
  assert.equal(f.balance(), 500);
});
