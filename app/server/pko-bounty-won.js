/** Ledger kinds that are bounty winnings: PKO knockout shares, the PKO champion's own head, Mystery envelopes. */
const BOUNTY_KINDS = ['bounty', 'pko_winner_bounty', 'mystery_bounty'];

/**
 * What `userId` won in bounties in one run of a PKO event: the cash half of each knockout plus,
 * for the champion, their own bounty. `runKey` is the run suffix every GG event reference ends
 * with (`:<start_at>`), so a daily event that reuses its id counts only today's run.
 */
export function bountyWonInRun(db, { tournamentId, userId, runKey }) {
  const suffix = String(runKey || '');
  const row = db.prepare(`SELECT COALESCE(SUM(amount), 0) AS won FROM transactions
    WHERE tournament_id = ? AND user_id = ? AND amount > 0
      AND kind IN (${BOUNTY_KINDS.map(() => '?').join(',')})
      AND (? = '' OR substr(reference, -length(?)) = ?)`).get(tournamentId, userId, ...BOUNTY_KINDS, suffix, suffix, suffix);
  return Number(row?.won) || 0;
}

/** The ledger reference of one fixed-bounty knockout: one per bust, so a re-entry busted later is separate. */
export function fixedKnockoutReference({ tournamentId, tableId, handNo, bustedId, runKey = '' }) {
  return `bounty:${tournamentId}:${tableId}:${handNo}:${bustedId}${runKey}`;
}

/** A GG-curve knockout with a fixed bounty: paid whole on each knockout, never added to anyone's head. */
export function isFixedGgKnockout(t) {
  return !!t && t.payout_curve === 'gg' && t.mode === 'BOUNTY' && !t.bounty_variant && Number(t.bounty) > 0;
}

/**
 * Whether a finish message also reports the player's bounty winnings (`bountyWon`), as GG's
 * finish screen does: GG-curve PKO and Mystery events, and Mystery Battle's final-table envelopes.
 */
export function reportsFinishBounty(t, tableTournament) {
  if (!t) return false;
  if (t.ruleset === 'play_mystery_battle') return true;
  if (isFixedGgKnockout(t)) return true;
  return t.payout_curve === 'gg' && (!!tableTournament?.progressiveBounty || t.mode === 'MYSTERY');
}
