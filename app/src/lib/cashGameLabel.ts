// Cash-game names as the lobby's game tabs show them, for pages that list a table's game.
const CASH_GAME_LABELS: Readonly<Record<string, string>> = {
  holdem: 'Hold’em',
  omaha: 'PLO',
  omaha5: 'PLO-5',
  omaha6: 'PLO-6',
  shortdeck: 'Short Deck',
  rush: 'Fast Fold',
};

export function cashGameLabel(game: string): string {
  const known = CASH_GAME_LABELS[game];
  if (known) return known;
  return game ? game.charAt(0).toUpperCase() + game.slice(1) : 'Poker';
}
