// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The newest movements of each wallet of one player. Play chips move on every hand, so the other wallets
 * have an index of their own: a gem from last year is found however many hands were played since.
 */
const PER_WALLET = 100;
const OTHER_WALLETS = ['USD', 'TICKET', 'GEM'];

export function ensureWalletIndex(db) {
  db.exec("CREATE INDEX IF NOT EXISTS idx_transactions_other_wallets ON transactions(user_id, currency, id) WHERE currency <> 'PLAY'");
}

export function newestOfEachWallet(db, userId) {
  const play = db.prepare("SELECT * FROM transactions WHERE user_id = ? AND currency = 'PLAY' ORDER BY id DESC LIMIT ?").all(userId, PER_WALLET);
  const other = db.prepare("SELECT * FROM transactions WHERE user_id = ? AND currency = ? AND currency <> 'PLAY' ORDER BY id DESC LIMIT ?");
  return [...play, ...OTHER_WALLETS.flatMap((currency) => other.all(userId, currency, PER_WALLET))].sort((a, b) => b.id - a.id);
}
