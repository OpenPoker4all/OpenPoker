type Edition = { start_at?: string; status?: string; run_id?: string };

export function lobbyChange(previous: Edition, current: Edition) {
  return previous.start_at !== current.start_at || previous.status !== current.status ||
    previous.run_id !== current.run_id;
}

export function recoveredChampion<T extends { id: number }>(firstSnapshot: boolean, winner: T | null | undefined, userId?: number) {
  return firstSnapshot && winner && Number(winner.id) === userId ? winner : null;
}
