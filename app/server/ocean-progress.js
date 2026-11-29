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
