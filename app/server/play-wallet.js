const MAX = Number.MAX_SAFE_INTEGER;

// GG-format Play Money events price entries in whole chips and charge the PLAY wallet in cents;
// legacy Play Money events charge buy-in plus fee as written.
// play_holdem_pko: public's regular Hold'em PKO rotation (Play Money preset).
export const usesFormatPlayWallet=t=>(['play_flip_go','play_target_satellite','play_mystery_battle'].includes(t?.ruleset)||(t?.ruleset==='play_holdem_pko'&&!!t?.play_money)||(t?.payout_curve==='gg'&&!!t?.play_money))&&!t?.chip_economy;

/** What one entry takes from the wallet balance, in the balance's own units. */
export const entryWalletCost=t=>(Number(t?.buyin||0)+Number(t?.fee||0))*(usesFormatPlayWallet(t)?100:1);
const MIGRATION_KEY = 'play_wallet_balance_v1';

function wholeToCents(delta) {
  if (!Number.isSafeInteger(delta)) throw new TypeError('Play Money delta must be a safe integer');
  const cents = delta * 100;
  if (!Number.isSafeInteger(cents)) throw new RangeError('Play Money delta overflows cents');
  return cents;
}

export function movePlayBalance(db, userId, wholeDelta) {
  const cents = wholeToCents(wholeDelta);
  if (!Number.isSafeInteger(userId)) throw new TypeError('Invalid user id');
  const updated = db.prepare(`UPDATE users SET balance=balance+?
    WHERE id=? AND typeof(balance)='integer' AND balance BETWEEN 0 AND ?
      AND balance+? BETWEEN 0 AND ? RETURNING balance`).get(cents, userId, MAX, cents, MAX);
  if (updated && Number.isSafeInteger(updated.balance)) return updated.balance / 100;
  const row = db.prepare('SELECT balance FROM users WHERE id=?').get(userId);
  if (!row) throw new Error('User balance not found');
  if (cents < 0) throw Object.assign(new Error('Insufficient Play Money'), { status: 400 });
  throw new RangeError('Play Money balance out of range');
}

export function migratePlayWallet(db) {
  db.exec('CREATE TABLE IF NOT EXISTS play_wallet_migrations(key TEXT PRIMARY KEY, completed_at TEXT NOT NULL DEFAULT (datetime(\'now\')))');
  db.exec('BEGIN IMMEDIATE');
  try {
    if (db.prepare('SELECT 1 FROM play_wallet_migrations WHERE key=?').get(MIGRATION_KEY)) {
      db.exec('COMMIT');
      return { migrated: 0, skipped: true };
    }
    const users = db.prepare('SELECT id,balance,play_chips FROM users ORDER BY id').all();
    const updates = [];
    for (const user of users) {
      if (!Number.isSafeInteger(user.balance) || user.balance < 0 || !Number.isSafeInteger(user.play_chips) || user.play_chips < 0)
        throw new TypeError(`Invalid legacy Play Money wallet for user ${user.id}`);
      const cents = user.play_chips * 100;
      const next = user.balance + cents;
      if (!Number.isSafeInteger(cents) || !Number.isSafeInteger(next) || next > MAX) throw new RangeError(`Legacy Play Money overflow for user ${user.id}`);
      if (user.play_chips > 0) updates.push({ ...user, cents, next });
    }
    const update = db.prepare('UPDATE users SET balance=?,play_chips=0 WHERE id=?');
    const insert = db.prepare('INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference) VALUES(?,?,?,?,?,?,?)');
    for (const user of updates) {
      const base = `play-wallet-consolidation:${user.id}`;
      update.run(user.next, user.id);
      insert.run(user.id, 'play_wallet_consolidation', 'PLAY', -user.play_chips, 0, 'Consolidated legacy whole-chip Play Money into balance cents', `${base}:legacy`);
      insert.run(user.id, 'play_wallet_consolidation', 'USD', user.cents, user.next, 'Consolidated legacy whole-chip Play Money into balance cents', `${base}:credit`);
    }
    db.prepare('INSERT INTO play_wallet_migrations(key) VALUES(?)').run(MIGRATION_KEY);
    db.exec('COMMIT');
    return { migrated: updates.length, skipped: false };
  } catch (error) {
    try { db.exec('ROLLBACK'); } catch { /* preserve original failure */ }
    throw error;
  }
}

