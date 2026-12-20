// Minutes from flight A in the observed PLAYGG Romania hourly cycle.
export const FLIP_OFFSETS = Object.freeze([0,10,20,30,35,40,45,55]);
export const flipFlightClosesAt = (t,flight) => Date.parse(t.start_at) + FLIP_OFFSETS[flight-1]*60_000;
export const flipGoStartsAt = t => Date.parse(t.start_at) + 60*60_000;

// A full nine-player H-only field goes straight to Go when H closes.
// Re-evaluate on each poll because registrations can still change.
export function projectedGoStart(db,t) {
  const stage=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id)?.stage;
  if (stage==='skip') return Date.parse(t.start_at);
  if (stage==='go' && !db.prepare(`SELECT 1 FROM flip_event_tables WHERE event=?
    UNION ALL SELECT 1 FROM flip_event_flights WHERE event=? LIMIT 1`).get(t.id,t.id)) {
    // A legacy nine-player field entered Go immediately. A multi-flight
    // field can have solo qualifiers, but those still have flight records.
    return Date.parse(t.start_at);
  }
  if (stage==='go_skipped') return flipFlightClosesAt(t,8);
  if (!stage || stage==='multi') {
    const direct=db.prepare(`SELECT count(DISTINCT user_id)=9 AND min(flight)=8 AND max(flight)=8
      AND NOT EXISTS(SELECT 1 FROM flip_event_tables WHERE event=?)
      AND NOT EXISTS(SELECT 1 FROM flip_event_flights WHERE event=?) AS ready
      FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed')`).get(t.id,t.id,t.id);
    if (direct.ready) return flipFlightClosesAt(t,8);
  }
  return flipGoStartsAt(t);
}
