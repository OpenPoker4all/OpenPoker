/** Sum a player's per-organizer balances (Cash Chips or Diamonds) into one total. */
export function totalBalance(rows: ReadonlyArray<{ readonly balance: number }> | null | undefined): number {
  if (!rows) return 0;
  return rows.reduce((sum, row) => sum + (Number.isFinite(row.balance) && row.balance > 0 ? row.balance : 0), 0);
}

/** Play Money is stored in cents; the app shows whole units everywhere. */
export function playMoneyUnits(cents: number | null | undefined): number {
  return Math.round((Number(cents) || 0) / 100);
}
