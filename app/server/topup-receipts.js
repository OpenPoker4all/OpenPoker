// SPDX-License-Identifier: AGPL-3.0-only
// One payment adds credits once, whichever way it is recorded and whatever reference is typed.
// Each top-up keeps every identifier known for its payment. A new top-up that shares one is the same
// payment. One that shares none, but cannot be told apart from an earlier top-up, is not credited.
const HASH = /^0x[0-9a-f]{64}$/;
const normal = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
const EMBEDDED = /(?<![0-9a-f])(?:0x[0-9a-f]{64}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?![0-9a-f])/g;
/** The reference itself and every payment ID or hash written inside it, so `nervixpay:<id>` and `<id>` are one payment. */
function referenceKeys(reference) {
  const text = normal(reference);
  // A payment link is shared by everyone who pays through it, so its ID does not identify a payment.
  const inside = text.replace(/\/l\/[0-9a-f-]{36}/g, ' ').match(EMBEDDED) ?? [];
  return [...new Set([text, ...inside])];
}
const hashIn = keys => { const hashes = keys.filter(key => HASH.test(key)); return hashes.length === 1 ? hashes[0] : null; };
function fail(message, status, code) { throw Object.assign(new Error(message), { status, code }); }

/** Returns the normalized blockchain transaction hash, or null when none was given. */
export function transactionKey(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || !HASH.test(normal(value))) fail('Enter the full transaction hash: 0x followed by 64 characters.', 400, 'transaction_invalid');
  return normal(value);
}

export function ensureTopupReceipts(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS topup_receipts (
      id INTEGER PRIMARY KEY AUTOINCREMENT, account TEXT NOT NULL, user_id INTEGER NOT NULL,
      amount_cents INTEGER NOT NULL, ledger_reference TEXT NOT NULL UNIQUE, transaction_hash TEXT,
      signed INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS topup_receipts_user ON topup_receipts(user_id,amount_cents);
    CREATE TABLE IF NOT EXISTS topup_receipt_keys (key TEXT PRIMARY KEY, receipt_id INTEGER NOT NULL REFERENCES topup_receipts(id));
  `);
}

function store(db, row, keys) {
  const { lastInsertRowid } = db.prepare(`INSERT INTO topup_receipts(account,user_id,amount_cents,ledger_reference,transaction_hash,signed,created_at)
    VALUES (?,?,?,?,?,?,?)`).run(row.account, row.userId, row.amountCents, row.ledgerReference, row.hash, row.signed ? 1 : 0, row.createdAt);
  link(db, keys, lastInsertRowid);
}

const link = (db, keys, id) => { for (const key of keys) db.prepare('INSERT OR IGNORE INTO topup_receipt_keys VALUES (?,?)').run(key, id); };
const matching = (db, keys) => db.prepare(`SELECT DISTINCT r.* FROM topup_receipts r JOIN topup_receipt_keys k ON k.receipt_id=r.id
  WHERE k.key IN (${keys.map(() => '?').join(',')}) ORDER BY r.id`).all(...keys);
const setHash = (db, receipt, hash) => { if (hash && !receipt.transaction_hash) db.prepare('UPDATE topup_receipts SET transaction_hash=? WHERE id=?').run(hash, receipt.id); };
const sameCredit = (receipt, { account, amountCents }) => receipt.account === account && receipt.amount_cents === amountCents;
const receiptOf = (row) => row.ledger_reference.replace(/^(topup|funding):/, '');
/** Marks a ledger row whose payment another receipt already stands for. */
const rowKey = (ledgerReference) => `ledger:${ledgerReference}`;

/**
 * Bring in top-ups recorded without receipts, by an earlier version. `rows` have account, userId, amountCents,
 * ledgerReference, reference and createdAt. Reads the ledger only. A payment it holds twice gets one receipt; one
 * recorded wrongly and then corrected keeps a receipt for each account and amount, so neither is credited again.
 */
export function importTopups(db, rows) {
  const known = db.prepare('SELECT 1 FROM topup_receipts WHERE ledger_reference=? UNION ALL SELECT 1 FROM topup_receipt_keys WHERE key=?');
  for (const row of rows) {
    if (known.get(row.ledgerReference, rowKey(row.ledgerReference))) continue;
    const keys = referenceKeys(row.reference), hash = hashIn(keys);
    const same = matching(db, keys).find(receipt => sameCredit(receipt, row));
    if (same) { link(db, [...keys, rowKey(row.ledgerReference)], same.id); setHash(db, same, hash); }
    else store(db, { ...row, hash, signed: false }, keys);
  }
}

/**
 * Call inside the transaction that adds the credits. Returns true for a new payment and false for one
 * already credited to this account; throws when the payment was used differently or cannot be told apart.
 */
export function claimTopup(db, { account, userId, amountCents, ledgerReference, reference, transactionId, signed = false, createdAt, conflict }) {
  if (!db.isTransaction) throw new Error('A top-up must be claimed inside a transaction.');
  const typed = referenceKeys(reference);
  const hash = transactionKey(transactionId) ?? hashIn(typed);
  const keys = [...new Set([...typed, hash].filter(Boolean))];
  let matches = matching(db, keys);
  if (matches.length) {
    // An old receipt recorded again. The payment may also stand under another account or amount, written down wrongly
    // before it was corrected; a record whose reference names the same payment is no conflict.
    const own = signed ? null : db.prepare('SELECT * FROM topup_receipts WHERE ledger_reference=?').get(ledgerReference);
    if (own && sameCredit(own, { account, amountCents })) {
      const samePayment = row => referenceKeys(receiptOf(row)).some(key => typed.includes(key));
      matches = [own, ...matches.filter(row => row.id !== own.id && (sameCredit(row, { account, amountCents }) || !samePayment(row)))];
    }
    const [old, ...others] = matches;
    const hashes = new Set([hash, ...matches.map(row => row.transaction_hash)].filter(Boolean));
    // Recording an old receipt again with its hash can show that an earlier version credited one payment twice.
    const oldAgain = !signed && matches.some(row => row.ledger_reference === ledgerReference);
    if (matches.some(row => !sameCredit(row, { account, amountCents })) || hashes.size > 1
      || (others.length && !oldAgain)) fail(conflict, 409, 'reference_conflict');
    for (const other of others) {
      db.prepare('UPDATE topup_receipt_keys SET receipt_id=? WHERE receipt_id=?').run(old.id, other.id);
      db.prepare('DELETE FROM topup_receipts WHERE id=?').run(other.id);
      link(db, [rowKey(other.ledger_reference)], old.id);
    }
    // Remember what this record adds, so that any of the identifiers finds the payment later.
    link(db, keys, old.id);
    setHash(db, old, [...hashes][0]);
    return false;
  }
  // Two different hashes, or two payment IDs that both came signed, prove two payments. Typed references alone do not.
  const doubt = db.prepare(`SELECT * FROM topup_receipts WHERE user_id=? AND amount_cents=?
    AND NOT (transaction_hash IS NOT NULL AND ? IS NOT NULL) AND NOT (signed=1 AND ?=1) ORDER BY id LIMIT 1`).get(userId, amountCents, hash, signed ? 1 : 0);
  if (doubt) {
    const receipt = receiptOf(doubt), day = doubt.created_at.slice(0, 10);
    fail(doubt.transaction_hash
      ? `The same amount was already added on ${day} (receipt ${receipt}). Add the transaction hash of this payment to show that it is a different one.`
      : `The same amount was already added on ${day} (receipt ${receipt}). If this is a different payment, first record receipt ${receipt} again with its own transaction hash. That adds no credits. Then record this one with its hash.`,
    409, 'topup_possible_duplicate');
  }
  store(db, { account, userId, amountCents, ledgerReference, hash, signed, createdAt }, keys);
  return true;
}
