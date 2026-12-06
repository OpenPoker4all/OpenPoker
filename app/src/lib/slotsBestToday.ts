export type SlotWin = { amount: number; memo: string };

/**
 * The "Your best today" card on Slots. Before a win it invites the first spin (signed in) or a
 * log-in (guest) instead of showing an empty dash or a zero amount.
 */
export function bestTodayCard({ mine, signedIn, format, gameName }: {
  mine: SlotWin | null | undefined;
  signedIn: boolean;
  format: (cents: number) => string;
  gameName: (memo: string) => string;
}): { amount: string; note: string; empty: boolean } {
  if (mine) return { amount: format(mine.amount), note: gameName(mine.memo), empty: false };
  return signedIn
    ? { amount: 'Ready to spin', note: 'Your first win today lands here', empty: true }
    : { amount: 'Log in to play', note: 'Your best win of the day lands here', empty: true };
}
