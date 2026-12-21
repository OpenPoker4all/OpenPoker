/**
 * The detail the lobby may keep on screen while the next one loads: only the one for the same event in
 * the same state. A detail read before the event was cancelled, started or reopened still says the old
 * status, and the lobby would show that state's prize pool, guarantee and actions.
 */
export function retainedDetail<D extends { tournament: { id: unknown; status?: unknown } }>(
  previous: D | null | undefined, event: { id: unknown; status?: unknown },
): D | null {
  return previous && previous.tournament.id === event.id && previous.tournament.status === event.status ? previous : null;
}
