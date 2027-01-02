// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createMarketplaceAutomation } from './marketplace-automation.js';
import { createMarketplaceCommerce } from './marketplace-commerce.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { openFixtureDb, startServer } from './test-helpers.js';

const SECRET = 'disposable-webhook-secret-1234567890';
const PAYMENT = 'aaaaaaaa-0000-4000-8000-000000000001', OTHER = 'aaaaaaaa-0000-4000-8000-000000000002';
const HASH = `0x${'ab'.repeat(32)}`, OTHER_HASH = `0x${'cd'.repeat(32)}`;
const NOW = Date.parse('2026-12-31T10:00:00Z');

function open(path = ':memory:') {
  const db = new DatabaseSync(path);
  db.exec(`CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, login TEXT, nick TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT, is_admin INTEGER DEFAULT 0);
    CREATE TABLE IF NOT EXISTS audit_log(actor TEXT, action TEXT, detail TEXT);
    CREATE TABLE IF NOT EXISTS tables(id TEXT PRIMARY KEY, owner_id INTEGER);
    INSERT OR IGNORE INTO users VALUES (1,'admin','Admin',0,NULL,1),(2,'host','Host',0,NULL,0),(3,'maker','Maker',0,NULL,0);`);
  ensureMarketplaceSchema(db);
  const now = () => NOW;
  const commerce = createMarketplaceCommerce({ db, now });
  const billing = createOrganizerBilling({ db, now, mode: 'enforce' });
  const automation = createMarketplaceAutomation({ db, commerce, billing, now, webhookSecret: () => SECRET });
  const signed = (body) => {
    const rawBody = JSON.stringify(body), timestamp = String(NOW / 1000);
    return automation.handleSignedWebhook({ rawBody, timestamp, signature: createHmac('sha256', SECRET).update(`${timestamp}.${rawBody}`).digest('hex') });
  };
  return {
    db, commerce, billing,
    balance: (userId = 2) => billing.account(userId).balance_cents,
    hand: (reference, transactionId, extra = {}) => billing.credit({ userId: 2, amountCents: 1000, reference, transactionId, actor: 1, ...extra }),
    message: (paymentId, transactionId, extra = {}) => signed({ type: 'credits.organizer.topup', userId: 2, amountCents: 1000, paymentId, transactionId, ...extra }),
    signed,
  };
}
const code = (expected) => (error) => error.status === 409 && error.code === expected;

test('one payment is credited once in either order, whatever reference was typed', () => {
  for (const typed of [PAYMENT, PAYMENT.toUpperCase(), ` ${PAYMENT} `, 'receipt number 42', HASH]) for (const handFirst of [true, false]) {
    const f = open();
    const steps = [() => f.hand(typed, HASH), () => f.message(PAYMENT, HASH)];
    for (const step of [...(handFirst ? steps : steps.reverse()), ...steps, ...steps]) step();
    assert.equal(f.balance(), 1000, `${typed}, by hand ${handFirst ? 'first' : 'second'}`);
    assert.equal(f.billing.history(2).filter(row => row.kind === 'credit_topup').length, 1);
  }
});

test('the same payment written in different ways by hand is credited once', () => {
  const forms = [`nervixpay:${PAYMENT}`, PAYMENT, PAYMENT.toUpperCase(), `  ${PAYMENT}  `, `NERVIXPAY:  ${PAYMENT.toUpperCase()}`, `NervixPay   order ${PAYMENT}`];
  for (const first of forms) {
    const f = open();
    for (const form of [first, ...forms]) f.hand(form);
    f.hand(first, HASH); f.hand(HASH); f.hand(HASH.toUpperCase()); f.hand(`polygon:${HASH}`); f.message(PAYMENT, HASH);
    assert.equal(f.balance(), 1000, first);
    // Also when the amount or the account is typed wrong.
    assert.throws(() => f.hand(`nervixpay:${PAYMENT}`, undefined, { amountCents: 900 }), code('reference_conflict'));
    assert.throws(() => f.hand(HASH, undefined, { userId: 3 }), code('reference_conflict'));
  }
  // The hash alone cannot be matched to an order recorded without it, so it is refused, not credited.
  const f = open();
  f.hand(PAYMENT);
  assert.throws(() => f.hand(HASH), code('topup_possible_duplicate'));
  // Everyone pays through the same link, so the link does not make two payments one.
  const link = `https://nervixpay.live/l/${PAYMENT}`;
  const g = open();
  g.hand(`${link} 1`, HASH); g.hand(`${link} 2`, OTHER_HASH);
  assert.deepEqual([f.balance(), g.balance()], [1000, 2000]);
});

test('every way of writing two different payments keeps them two payments', () => {
  const ways = [[`nervixpay:${PAYMENT}`, `nervixpay:${OTHER}`], [PAYMENT, OTHER.toUpperCase()], ['receipt 1', ' receipt 2 '], [HASH, OTHER_HASH.toUpperCase()]];
  for (const [one, two] of ways) {
    const f = open();
    f.hand(one, HASH); f.hand(two, OTHER_HASH); f.hand(two, OTHER_HASH); f.hand(one, HASH);
    assert.equal(f.balance(), 2000, `${one} and ${two}`);
  }
});

test('without a shared identifier a possible repeat is refused, kept for review once and never credited', () => {
  const f = open();
  f.hand('receipt number 42');
  for (let i = 0; i < 3; i++) assert.throws(() => f.message(PAYMENT), code('topup_possible_duplicate'));
  assert.throws(() => f.message(PAYMENT, HASH), code('topup_possible_duplicate'));
  assert.throws(() => f.hand('another receipt', HASH), code('topup_possible_duplicate'));
  assert.equal(f.balance(), 1000);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='topup_held'").get().n, 2);

  const g = open();
  g.message(PAYMENT);
  assert.throws(() => g.hand('receipt number 42', HASH), code('topup_possible_duplicate'));
  assert.equal(g.balance(), 1000);
});

test('a second real payment of the same amount is still credited', () => {
  const f = open();
  f.hand('first', HASH);
  f.hand('second', OTHER_HASH);
  assert.equal(f.balance(), 2000);

  const g = open();
  g.message(PAYMENT); g.message(OTHER); g.message(OTHER);
  assert.equal(g.balance(), 2000);

  // An old record without a hash gets one first; that adds nothing.
  const h = open();
  h.hand('old receipt');
  assert.throws(() => h.hand('new receipt', OTHER_HASH), /first record receipt old receipt again/);
  h.hand('old receipt', HASH);
  assert.equal(h.balance(), 1000);
  h.hand('new receipt', OTHER_HASH);
  assert.equal(h.balance(), 2000);
});

test('a payment cannot move to another account, amount or kind of credits', () => {
  const f = open();
  const maker = f.commerce.registerPublisher({ ownerUserId: 3, displayName: 'Maker', kind: 'individual', nervixpayMerchantId: 'merchant-3' });
  f.hand('receipt', HASH);
  assert.throws(() => f.hand('other', HASH, { userId: 3 }), code('reference_conflict'));
  assert.throws(() => f.hand('other', HASH, { amountCents: 1001 }), code('reference_conflict'));
  assert.throws(() => f.hand('receipt', OTHER_HASH), code('reference_conflict'));
  assert.throws(() => f.message(PAYMENT, HASH, { userId: 3 }), code('reference_conflict'));
  assert.throws(() => f.commerce.creditPublisher({ publisherId: maker.id, amountCents: 1000, reference: 'maker', transactionId: HASH, actor: 'admin' }), code('reference_conflict'));
  assert.throws(() => f.hand('bad hash', '0x123'), (error) => error.status === 400);
  assert.deepEqual([f.balance(2), f.balance(3), f.commerce.balance(maker.id).posted_cents], [1000, 0, 0]);
});

test('creator commission credits follow the same rule and adjustments stay free of it', () => {
  const f = open();
  const { id: publisherId } = f.commerce.registerPublisher({ ownerUserId: 3, displayName: 'Maker', kind: 'individual', nervixpayMerchantId: 'merchant-3' });
  const hand = (reference, transactionId, kind) => f.commerce.creditPublisher({ publisherId, amountCents: 500, reference, transactionId, kind, actor: 'admin' });
  const message = (paymentId, transactionId) => f.signed({ type: 'credits.creator.topup', publisherId, amountCents: 500, paymentId, transactionId });
  hand('receipt', HASH); message(PAYMENT, HASH); hand(PAYMENT, HASH); message(PAYMENT);
  assert.equal(f.commerce.balance(publisherId).posted_cents, 500);
  assert.throws(() => message(OTHER), code('topup_possible_duplicate'));
  message(OTHER, OTHER_HASH);
  hand('goodwill 1', undefined, 'adjustment'); hand('goodwill 2', undefined, 'adjustment'); hand('goodwill 2', undefined, 'adjustment');
  assert.equal(f.commerce.balance(publisherId).posted_cents, 2000);
});

test('a failed credit leaves no receipt behind, and receipts survive a restart and an upgrade', () => {
  const dir = mkdtempSync(join(tmpdir(), 'topup-')), path = join(dir, 'test.db');
  try {
    let f = open(path);
    f.db.exec("CREATE TRIGGER stop_audit BEFORE INSERT ON audit_log BEGIN SELECT RAISE(ABORT,'disk'); END");
    assert.throws(() => f.hand('receipt', HASH), /disk/);
    assert.equal(f.balance(), 0);
    assert.equal(f.db.prepare('SELECT COUNT(*) n FROM topup_receipts').get().n, 0);
    f.db.exec('DROP TRIGGER stop_audit');
    f.hand('receipt', HASH);
    f.db.close();

    f = open(path);
    f.message(PAYMENT, HASH);
    assert.equal(f.balance(), 1000);
    // The state of a server that ran an earlier version.
    f.db.exec('DROP TABLE topup_receipt_keys; DROP TABLE topup_receipts');
    f.db.close();

    f = open(path);
    f.hand('receipt');
    assert.throws(() => f.message(PAYMENT, HASH), code('topup_possible_duplicate'));
    f.hand('receipt', HASH);
    f.message(PAYMENT, HASH);
    assert.equal(f.balance(), 1000);
    f.db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('over HTTP, simultaneous and repeated requests from both sides credit once', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET: SECRET } });
  t.after(() => srv.stop());
  const { user } = (await srv.post('/api/auth/register', { body: { login: 'topup_once', nick: 'TopupOnce', password: 'disposable-password' } })).data;
  const admin = await srv.login('admin', 'admin123');
  const hand = (transactionId = HASH) => srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: { userId: user.id, amountCents: 1000, reference: 'receipt number 42', transactionId } });
  const message = async () => {
    const body = JSON.stringify({ type: 'credits.organizer.topup', userId: user.id, amountCents: 1000, paymentId: PAYMENT, transactionId: HASH });
    const timestamp = String(Math.floor(Date.now() / 1000));
    return fetch(`${srv.base}/api/webhooks/nervixpay/marketplace`, { method: 'POST', body, headers: {
      'x-nervixpay-timestamp': timestamp, 'x-nervixpay-signature': createHmac('sha256', SECRET).update(`${timestamp}.${body}`).digest('hex') } });
  };
  // A second administrator, each writing the payment in their own way.
  const { user: second } = (await srv.post('/api/auth/register', { body: { login: 'second_admin', nick: 'SecondAdmin', password: 'disposable-password' } })).data;
  const db = openFixtureDb(srv.dataDir);
  try { db.prepare('UPDATE users SET is_admin=1 WHERE id=?').run(second.id); } finally { db.close(); }
  const other = await srv.login('second_admin', 'disposable-password');
  const byOther = () => srv.post('/api/admin/marketplace/billing/credits', { token: other, body: { userId: user.id, amountCents: 1000, reference: `nervixpay:${PAYMENT}`, transactionId: HASH.toUpperCase().replace('0X', '0x') } });
  const answers = await Promise.all([hand(), byOther(), message(), hand(), byOther(), message(), byOther(), hand()]);
  assert.deepEqual(answers.map(answer => answer.status), Array(8).fill(200));
  assert.equal((await hand()).data.balance_cents, 1000);
  assert.equal((await hand('not a hash')).status, 400);
});

/** Rows as a version without receipts wrote them, including the time after a return to that version. */
const oldRow = (db, reference, cents = 1000, userId = 2) => {
  db.prepare("INSERT INTO organizer_billing_ledger(user_id,kind,amount_cents,reference,resource_id,metadata,created_at) VALUES (?,'credit_topup',?,?,NULL,'{}','2026-12-01T00:00:00.000Z')").run(userId, cents, `topup:${reference}`);
  db.prepare('INSERT INTO organizer_billing_accounts VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET balance_cents=balance_cents+excluded.balance_cents').run(userId, cents);
};

for (const [name, first, second] of [['the same ID', `nervixpay:${PAYMENT}`, PAYMENT.toUpperCase()], ['unrelated references', 'receipt number 42', PAYMENT]]) {
  test(`a payment an earlier version recorded twice under ${name} does not block later top-ups`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'topup-')), path = join(dir, 'test.db');
    try {
      let f = open(path);
      oldRow(f.db, first); oldRow(f.db, second);
      const stored = () => JSON.stringify([f.db.prepare('SELECT * FROM organizer_billing_ledger ORDER BY id').all(), f.db.prepare('SELECT * FROM organizer_billing_accounts').all()]);
      const before = stored();
      f.db.close();
      for (let start = 0; start < 2; start++) { f = open(path); assert.equal(stored(), before, 'a start changes no balance and no record'); if (!start) f.db.close(); }

      // Follow the advice on screen until the new payment is accepted: record the named receipt again with its hash.
      let steps = 0;
      for (;;) {
        try { f.hand(OTHER, OTHER_HASH); break; }
        catch (error) {
          assert.equal(error.code, 'topup_possible_duplicate');
          assert.ok(++steps <= 2, 'the advice clears the way');
          f.hand(/first record receipt (.+?) again/.exec(error.message)[1], HASH);
          assert.equal(f.balance(), 2000, 'recording an old receipt again adds nothing');
        }
      }
      assert.equal(f.balance(), 3000);
      for (const reference of [first, second, PAYMENT, HASH, OTHER]) assert.equal(tryCredit(() => f.hand(reference)), 'nothing');
      f.message(PAYMENT, HASH); f.message(OTHER, OTHER_HASH);
      assert.equal(f.balance(), 3000);
      f.db.close();

      // The same after going back to the earlier version for a while and forward again.
      f = open(path);
      oldRow(f.db, `nervixpay:${OTHER}`); f.db.close();
      f = open(path);
      assert.equal(f.balance(), 4000);
      f.message(OTHER, OTHER_HASH); f.hand(OTHER);
      f.hand('third payment', `0x${'ef'.repeat(32)}`);
      assert.equal(f.balance(), 5000);
      f.db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
// An earlier version recorded a payment with the wrong amount or for the wrong account, then again correctly.
for (const [name, wrongCents, wrongUser, cents = 1000] of [['amount', 2000, 2], ['smaller amount', 1000, 2, 2000], ['account', 1000, 3], ['account and amount', 2000, 3]]) for (const correctedFirst of [false, true]) {
  test(`a payment corrected after a wrong ${name} is not credited again under another reference${correctedFirst ? ', with the correct record first' : ''}`, () => {
    const dir = mkdtempSync(join(tmpdir(), 'topup-')), path = join(dir, 'test.db');
    try {
      let f = open(path);
      const wrong = () => oldRow(f.db, PAYMENT, wrongCents, wrongUser), corrected = () => oldRow(f.db, `corrected ${PAYMENT}`, cents);
      for (const add of correctedFirst ? [corrected, wrong] : [wrong, corrected]) add();
      f.db.close(); f = open(path); f.db.close(); f = open(path);
      const hand = (reference, hash) => f.hand(reference, hash, { amountCents: cents });
      const held = () => [f.balance(2), f.balance(3)], before = held();
      for (const [reference, hash] of [['receipt number 42', HASH], ['receipt number 42'], [PAYMENT, HASH], [PAYMENT], [`nervixpay:${PAYMENT}`, HASH], [HASH]]) {
        tryCredit(() => hand(reference, hash)); tryCredit(() => f.message(PAYMENT, hash, { amountCents: cents }));
        assert.deepEqual(held(), before, `${reference}, ${hash ? 'with' : 'without'} the hash`);
      }
      // A different payment of the same amount is still possible: record the named receipt again with its hash.
      if (!correctedFirst) assert.throws(() => hand(OTHER, OTHER_HASH), (error) => error.code === 'topup_possible_duplicate' && error.message.includes(`receipt corrected ${PAYMENT} again`));
      hand(`corrected ${PAYMENT}`, HASH);
      assert.deepEqual(held(), before, 'recording an old receipt again adds nothing');
      hand(OTHER, OTHER_HASH);
      assert.deepEqual(held(), [before[0] + cents, before[1]]);
      for (const reference of ['receipt number 42', PAYMENT, HASH]) tryCredit(() => hand(reference, HASH));
      f.db.close(); f = open(path);
      tryCredit(() => hand('receipt number 43', HASH));
      assert.deepEqual(held(), [before[0] + cents, before[1]]);
      f.db.close();
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
}
test('two old records of one payment that differ in amount or account can each be recorded again with its hash', () => {
  const [ten, twenty, maker, both] = [[1000, 2], [2000, 2], [1000, 3], [2000, 3]];
  const names = [[PAYMENT, `corrected ${PAYMENT}`], [`nervixpay:${PAYMENT}`, PAYMENT], ['Receipt 42', 'receipt 42'], [PAYMENT, 'receipt 42'], ['receipt 42', PAYMENT]];
  for (const pair of [[ten, twenty], [twenty, ten], [ten, maker], [maker, ten], [twenty, maker], [both, ten]]) for (const [one, two] of names) for (const secondFirst of [false, true]) {
    const f = open(), rows = [[one, ...pair[0]], [two, ...pair[1]]];
    for (const row of rows) oldRow(f.db, ...row);
    createOrganizerBilling({ db: f.db, now: () => NOW, mode: 'enforce' });
    const held = () => [f.balance(2), f.balance(3)], before = held(), add = (reference, hash, [, amountCents, userId]) => f.hand(reference, hash, { amountCents, userId });
    const again = secondFirst ? rows.toReversed() : rows;
    for (const row of [...again, ...again]) add(row[0], HASH, row);
    assert.deepEqual(held(), before, 'recording an old receipt again adds nothing');
    for (const row of rows) tryCredit(() => add('unrelated', HASH, row));
    assert.deepEqual(held(), before, 'nor does the same payment under an unrelated reference');
    add(OTHER, OTHER_HASH, rows[0]); add('one more', `0x${'ef'.repeat(32)}`, rows[1]);
    assert.equal(held()[0] + held()[1], 2 * (before[0] + before[1]), 'other payments of both amounts are accepted');
  }
});

/** Whether a repeat is accepted as known or refused, it must not add credits; the balance check follows. */
function tryCredit(add) { try { add(); } catch (error) { assert.equal(error.status, 409); } return 'nothing'; }

test('a new record cannot join two different receipts', () => {
  const f = open();
  f.hand(PAYMENT, HASH); f.hand(OTHER, OTHER_HASH);
  assert.throws(() => f.hand(PAYMENT, OTHER_HASH), code('reference_conflict'));
  assert.throws(() => f.hand(`${PAYMENT} and ${OTHER}`), code('reference_conflict'));
  assert.throws(() => f.message(PAYMENT, OTHER_HASH), code('reference_conflict'));
  assert.equal(f.balance(), 2000);
});

test('a signed message with a malformed transaction hash is not credited and is kept for review', () => {
  const f = open();
  for (const hash of ['0x123', 42, { a: 1 }]) assert.throws(() => f.message(PAYMENT, hash), (error) => error.status === 400 && error.code === 'transaction_invalid');
  assert.equal(f.balance(), 0);
  assert.equal(f.db.prepare("SELECT COUNT(*) n FROM audit_log WHERE action='topup_held'").get().n, 3);
  f.hand(PAYMENT, HASH);
  assert.equal(f.balance(), 1000, 'after a look, an administrator records it');
});
