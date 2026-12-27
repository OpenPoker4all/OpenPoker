// A Target Stack Satellite ends when one entrant is left with chips. That entrant can be one
// who sat down during the hand that ended it: paid, holding a full stack, never dealt a card.
// Saved hands decide it, because they survive table moves and restarts; a seat's own count
// of hands does not.

/** Ids dealt into a saved hand, or null when the row cannot be read. */
function dealtIds(playersJson) {
  try {
    return JSON.parse(playersJson).filter((player) => player?.inHand).map((player) => Number(player.id));
  } catch {
    return null;
  }
}

/**
 * The players of `players` who hold an entry in the event and were dealt into none of its
 * hands since they registered. An entry is only given back on proof: at least one hand was
 * saved since the registration, and every one of them shows the player sat it out. A hand
 * that cannot be read counts as dealt.
 */
export function undealtEntrants(db, tournamentId, players) {
  if (!players.length) return [];
  const registeredAt = db.prepare('SELECT created_at FROM tourney_regs WHERE tournament_id=? AND user_id=?');
  const handsSince = db.prepare('SELECT players FROM hands WHERE tournament_id=? AND created_at>=?');
  return players.filter((player) => {
    const registration = registeredAt.get(tournamentId, player.id);
    if (!registration) return false;
    const hands = handsSince.all(tournamentId, registration.created_at);
    return hands.length > 0 && hands.every((hand) => dealtIds(hand.players)?.includes(Number(player.id)) === false);
  });
}
