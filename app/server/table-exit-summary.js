// SPDX-License-Identifier: AGPL-3.0-only
// Only settled Play Money sessions qualify. Include chips returned before standing up.
export function tableExitSummary(rows, wallet, postedBlinds = 0) {
  if (!Number.isSafeInteger(wallet) || !rows.some(r => r.kind === 'buyin' && r.amount < 0)
    || !rows.some(r => (r.kind === 'cashout' || r.kind === 'session_close') && r.amount >= 0)) return null;
  let buyIn = 0, returned = 0;
  for (const { kind, amount } of rows) {
    if (kind === 'buyin' || kind === 'rebuy') buyIn -= amount;
    if (kind === 'cashout' || kind === 'chips_refund' || kind === 'remove_chips') returned += amount;
  }
  return { buyIn, returned, net: returned - buyIn, wallet, postedBlinds };
}
