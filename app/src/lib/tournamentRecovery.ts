type Edition = { start_at?: string; status?: string; run_id?: string };

export function lobbyChange(previous: Edition, current: Edition) {
  return previous.start_at !== current.start_at || previous.status !== current.status ||
    previous.run_id !== current.run_id;
}

export function recoveredChampion<T extends { id: number }>(firstSnapshot: boolean, winner: T | null | undefined, userId?: number) {
  return firstSnapshot && winner && Number(winner.id) === userId ? winner : null;
}

type Deal = { id: string; tableEpoch?: string; handNo: number; street: string; tournament?: { id?: string | null } | null };

/** A new table instance replaying the interrupted deal, not a routine socket reconnect. */
export function replayedHand(before: Deal | null, after: Deal) {
  if (!before?.tournament?.id || before.tournament.id !== after.tournament?.id || before.id !== after.id ||
      !before.tableEpoch || !after.tableEpoch || before.tableEpoch === after.tableEpoch ||
      !['preflop', 'flop', 'turn', 'river'].includes(before.street)) return null;
  return before.handNo === after.handNo || (after.street === 'idle' && before.handNo === after.handNo + 1)
    ? before.handNo : null;
}

export function finishStatus(result: { provisional?: boolean; seatStatus?: string }) {
  if (result.provisional) return 'Your place is provisional. Final results are pending.';
  switch (result.seatStatus) {
    case 'registered': return 'Your satellite seat is registered.';
    case 'target_unavailable': return 'Registration is pending. Your ticket is in your wallet.';
    case 'converted': return 'Your seat was converted to a value ticket.';
    default: return null;
  }
}
