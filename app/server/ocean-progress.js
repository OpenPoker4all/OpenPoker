import { oceanTierFor } from './ocean-tiers.js';

// Ocean ladder progress: the Play Money a player bet in one poker hand.

/**
 * Play Money a seated human bet in this hand. Only play-money cash tables count:
 * organizer Cash Chip tables and tournament chips are not Play Money, and bots never rank.
 */
export function playMoneyBet(table, participant) {
  if (!participant || participant.isBot) return 0;
  if (table?.cfg?.chip_economy || table?.tournament) return 0;
  const bet = Number(participant.totalBet);
  return Number.isFinite(bet) && bet > 0 ? Math.round(bet) : 0;
}

const isRankedTable = (table) => !(table?.cfg?.chip_economy || table?.tournament || table?.spin);
const chipsIn = (p) => Math.max(0, Number(p?.totalBet) || 0);

/**
 * Ocean Points a seated human earns from one hand: 1 per cent of rake (100 per 1 Play Money),
 * shared by how much of the pot each player put in. Only Play Money cash tables count.
 */
export function oceanPoints(table, participant, rake, participants) {
  if (!participant || participant.isBot || !(Number(rake) > 0) || !isRankedTable(table)) return 0;
  const total = (participants || []).reduce((sum, p) => sum + chipsIn(p), 0);
  const mine = chipsIn(participant);
  return total > 0 && mine > 0 ? Math.floor((Number(rake) * mine) / total) : 0;
}

/** GEMs for a hand: its Ocean Points times the GEM multiplier of the rank the player held before it. */
export function oceanGems(points, pointsBefore) {
  const p = Number(points);
  if (!(p > 0)) return 0;
  return Math.floor(p * oceanTierFor(pointsBefore).gems);
}
