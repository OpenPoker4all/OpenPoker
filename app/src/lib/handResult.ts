type Winner = { id?: number; nick?: string; amount?: number };
type Player = { id?: number; nick?: string; totalBet?: number };
export type HistoryHand = { wholeChips?: boolean; players?: Player[]; result?: { winners?: Winner[] } };
type Viewer = { id?: number | null; nick?: string | null } | null | undefined;

const isViewer = (row: { id?: number; nick?: string }, viewer: Viewer) =>
  (viewer?.id != null && row.id === viewer.id) || (!!viewer?.nick && row.nick === viewer.nick);

/** What the viewer gained or lost in one hand: chips won less chips put in. */
export function handResult(hand: HistoryHand, viewer: Viewer): { net: number; label: 'Won' | 'Lost' | 'Even' | 'Folded' } {
  const paid = hand.players?.find((p) => isViewer(p, viewer))?.totalBet || 0;
  const won = (hand.result?.winners ?? []).filter((w) => isViewer(w, viewer)).reduce((sum, w) => sum + (w.amount || 0), 0);
  const net = won - paid;
  if (net > 0) return { net, label: 'Won' };
  if (net < 0) return { net, label: 'Lost' };
  return { net, label: won > 0 ? 'Even' : 'Folded' };
}

/** Net Play Money. Event chips and organizer Cash Chips are different units, so they are left out. */
export const playMoneyNet = (hands: readonly HistoryHand[], viewer: Viewer) =>
  hands.filter((hand) => !hand.wholeChips).reduce((sum, hand) => sum + handResult(hand, viewer).net, 0);
