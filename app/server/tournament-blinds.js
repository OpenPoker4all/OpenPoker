import {flipGoLevels} from './flip-go-blinds.js';
import { ggBlindLevels, ggLevelAt } from './gg-tournament-rules.js';

// BB sizes per 100 starting blind chips. Repeat the ladder at the next
// denomination; the final row of each decade transitions into 1000.
const ladders = {
  Regular: [100, 125, 150, 190, 230, 280, 350, 430, 530, 650, 800],
  Turbo: [100, 125, 150, 185, 225, 275, 340, 420, 520, 650, 800],
  Hyper: [100, 125, 155, 195, 245, 305, 380, 475, 595, 745],
};
export const MAX_TOURNAMENT_LEVEL = 100;

export function clampTournamentLevel(level, tournament) {
  const n = Math.floor(Number(level));
  if (!Number.isFinite(n) || n < 1) return 1;
  if (tournament?.flipGoLevels) return Math.min(flipGoLevels.length, n);
  if (tournament?.ggStructure) {
    const levels = ggBlindLevels(tournament.ggStructure, {
      startingStack: tournament.startingStack,
      levelMinutes: tournament.blindEvery,
    });
    if (levels?.length) return Math.min(levels.length, n);
  }
  return Math.min(MAX_TOURNAMENT_LEVEL, n);
}

export function tournamentLevelBlinds(tournament = {}, level = 1) {
  if (tournament.flipGoLevels) return flipGoLevels[clampTournamentLevel(level, tournament) - 1];
  if (tournament.ggStructure) {
    const row = ggLevelAt(tournament.ggStructure, level, {
      startingStack: tournament.startingStack,
      levelMinutes: tournament.blindEvery,
    });
    if (row) return { sb: row.sb, bb: row.bb, ante: row.ante, anteMode: row.anteMode };
  }
  const i = clampTournamentLevel(level, tournament) - 1;
  const rows = ladders[tournament.structure] || ladders.Regular;
  const factor = rows[i % rows.length] / 100 * 10 ** Math.floor(i / rows.length);
  const chips = n => Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.round(n) || 0));
  const blind = base => {
    const amount = base * factor;
    // Round later levels to chip denominations (5, 50, 500, ...).
    const unit = i && amount >= 50 ? 5 * 10 ** Math.floor(Math.log10(amount / 50)) : 1;
    return chips(Math.round(amount / unit) * unit);
  };
  const bb = blind(tournament.baseBb);
  const ante = tournament.anteMode === 'big-blind' ? (i ? bb : 0)
    : chips(bb * (tournament.baseAnte / tournament.baseBb || 0));
  return { sb: blind(tournament.baseSb), bb, ante };
}
