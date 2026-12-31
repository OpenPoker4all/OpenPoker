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
  for (const key of keys) db.prepare('INSERT OR IGNORE INTO topup_receipt_keys VALUES (?,?)').run(key, lastInsertRowid);
}

/** Bring in top-ups recorded before receipts were kept. `rows` have account, userId, amountCents, ledgerReference, reference and createdAt. */
export function importTopups(db, rows) {
  const known = db.prepare('SELECT 1 FROM topup_receipts WHERE ledger_reference=?');
  for (const row of rows) {
    if (known.get(row.ledgerReference)) continue;
    const keys = referenceKeys(row.reference);
    store(db, { ...row, hash: hashIn(keys), signed: false }, keys);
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
  const matches = db.prepare(`SELECT DISTINCT r.* FROM topup_receipts r JOIN topup_receipt_keys k ON k.receipt_id=r.id
    WHERE k.key IN (${keys.map(() => '?').join(',')})`).all(...keys);
  if (matches.length) {
    const [old] = matches;
    if (matches.length > 1 || old.account !== account || old.amount_cents !== amountCents
      || (hash && old.transaction_hash && old.transaction_hash !== hash)) fail(conflict, 409, 'reference_conflict');
    // Remember what this record adds, so that any of the identifiers finds the payment later.
    for (const value of keys) db.prepare('INSERT OR IGNORE INTO topup_receipt_keys VALUES (?,?)').run(value, old.id);
    if (hash && !old.transaction_hash) db.prepare('UPDATE topup_receipts SET transaction_hash=? WHERE id=?').run(hash, old.id);
    return false;
  }
  // Two different hashes, or two payment IDs that both came signed, prove two payments. Typed references alone do not.
  const doubt = db.prepare(`SELECT * FROM topup_receipts WHERE user_id=? AND amount_cents=?
    AND NOT (transaction_hash IS NOT NULL AND ? IS NOT NULL) AND NOT (signed=1 AND ?=1) ORDER BY id LIMIT 1`).get(userId, amountCents, hash, signed ? 1 : 0);
  if (doubt) {
    const receipt = doubt.ledger_reference.replace(/^(topup|funding):/, ''), day = doubt.created_at.slice(0, 10);
    fail(doubt.transaction_hash
      ? `The same amount was already added on ${day} (receipt ${receipt}). Add the transaction hash of this payment to show that it is a different one.`
      : `The same amount was already added on ${day} (receipt ${receipt}). If this is a different payment, first record receipt ${receipt} again with its own transaction hash. That adds no credits. Then record this one with its hash.`,
    409, 'topup_possible_duplicate');
  }
  store(db, { account, userId, amountCents, ledgerReference, hash, signed, createdAt }, keys);
  return true;
}
