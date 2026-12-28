// SPDX-License-Identifier: AGPL-3.0-only
// Which stored amounts are whole chips. Everything else is Play Money in hundredths.
// The page has the same rule for events in src/lib/tournamentMoney.ts (usesWholePlayChips).
const WHOLE_CHIP_RULESETS = new Set(['play_short_deck_pko', 'play_flip_go', 'play_target_satellite', 'play_mystery_battle', 'play_holdem_pko']);

/** Prices and blinds of one table or event row. */
export const hasWholeChips = (row) => Boolean(row && (row.chip_economy || WHOLE_CHIP_RULESETS.has(row.ruleset) || (row.payout_curve === 'gg' && row.play_money)));

/** SQL for a row `h` of hands: chips at an event or an organizer's chip table are whole. */
export const HAND_WHOLE_CHIPS = `(h.tournament_id IS NOT NULL OR COALESCE(json_extract(CASE WHEN json_valid(h.meta) THEN h.meta END, '$.wholeChips'), 0) = 1
  OR COALESCE((SELECT chip_economy FROM tables WHERE id = h.table_id), 0) = 1)`;
