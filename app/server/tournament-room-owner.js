/**
 * Owns the live TournamentRoom map and its lifecycle: construction, restart
 * restore, snapshot scheduling, sweeps and disposal. The table/DB/socket work
 * is injected through `makeRoom` and the snapshot callbacks, so this boundary
 * can move into a dedicated room-owner process later without changing callers.
 */
export class TournamentRoomOwner {
  constructor({
    rooms = new Map(),
    makeRoom,
    loadSnapshot = null,
    saveSnapshot,
    deleteSnapshot = null,
    now = () => Date.now(),
    scheduleMs = 250,
  } = {}) {
    if (typeof makeRoom !== 'function') throw new Error('makeRoom is required');
    if (typeof saveSnapshot !== 'function') throw new Error('saveSnapshot is required');
    this.rooms = rooms;
    this.makeRoom = makeRoom;
    this.loadSnapshot = loadSnapshot;
    this.saveSnapshot = saveSnapshot;
    this.deleteSnapshot = deleteSnapshot;
    this.now = now;
    this.scheduleMs = scheduleMs;
    this.saveTimers = new Map();
  }

  get(id) { return this.rooms.get(id) || null; }
  all() { return [...this.rooms.values()]; }

  /** Create a room once; a running event is restored from its last snapshot. */
  ensure(t) {
    const existing = this.rooms.get(t.id);
    if (existing) return existing;
    const room = this.makeRoom(t);
    let saved = null;
    if (t.status === 'running' && this.loadSnapshot) {
      saved = this.loadSnapshot(t.id);
      if (saved) {
        // Restoring seats can synchronously attempt the first hand. Its deal gate
        // must already see this room (including a persisted tournament break).
        this.rooms.set(t.id, room);
        try {
          if (room.restore(saved, this.now())) {
            room.syncLevel?.();
            room.restoredAt = this.now();
          }
        } catch { /* keep the fresh room when a snapshot cannot be applied */ }
      }
    }
    this.rooms.set(t.id, room);
    return room;
  }

  dispose(id, { force = false } = {}) {
    clearTimeout(this.saveTimers.get(id));
    this.saveTimers.delete(id);
    const room = this.rooms.get(id);
    if (!room) return;
    room.dispose({ force });
    this.rooms.delete(id);
    this.deleteSnapshot?.(id);
  }

  save(room, opts = {}) {
    if (this.stopped) return { ok: false, reason: 'shutdown' };
    if (!room || room.winner) return { ok: false, reason: 'finished' };
    try {
      return this.saveSnapshot(room, opts);
    } catch {
      return { ok: false, reason: 'snapshot failed' };
    }
  }

  schedule(room) {
    if (this.stopped) return;
    if (!room || room.winner || this.saveTimers.has(room.id)) return;
    const timer = setTimeout(() => {
      this.saveTimers.delete(room.id);
      // With several flights one of them is nearly always in a hand, and a plain save is then
      // refused. Fall back to the shutdown form (live hands at their start stacks) so the last
      // bust, prize and bounty are on disk within the save delay, not whenever all flights idle.
      // A routine save: the next one follows soon, so the store need not wait for the disk.
      if (this.save(room, { routine: true }).reason === 'hand in progress') this.save(room, { voidLiveHands: true, routine: true });
    }, this.scheduleMs);
    timer.unref?.();
    this.saveTimers.set(room.id, timer);
  }

  snapshot(id) {
    const room = this.get(id);
    if (!room) return { ok: false, reason: 'room not running' };
    return this.save(room);
  }

  snapshotAll() {
    const results = [];
    for (const room of this.rooms.values()) results.push({ id: room.id, ...this.save(room) });
    return { saved: results.filter((result) => result.ok).length, skipped: results.filter((result) => !result.ok).length, rooms: results };
  }

  /** Save every room; `{ voidLiveHands: true }` at shutdown so a mid-hand room is saved too. */
  flushAll({ shutdown = false, ...opts } = {}) {
    // During HTTP drain the table map is already empty. Never save it over
    // the final checkpoint or let the next sweep prune the saved flights.
    if (shutdown) {
      for (const timer of this.saveTimers.values()) clearTimeout(timer);
      this.saveTimers.clear();
    }
    for (const room of this.rooms.values()) this.save(room, opts);
    if (shutdown) this.stopped = true;
  }

  restoreRunning(rows) {
    let restored = 0;
    for (const t of rows) {
      try {
        const room = this.ensure(t);
        room.syncLevel?.();
        restored += 1;
      } catch { /* one bad event must not block the others */ }
    }
    return restored;
  }

  sweepAll() {
    if (this.stopped) return;
    for (const room of this.rooms.values()) {
      try {
        const result = room.sweep();
        if (result?.moves?.length || result?.broken?.length) this.schedule(room);
      } catch { /* keep the other rooms sweeping */ }
    }
  }

  scheduleAll() {
    for (const room of this.rooms.values()) this.schedule(room);
  }

  /** Drop finished, empty rooms (their snapshots were already removed on completion). */
  removeFinished() {
    for (const [id, room] of this.rooms) {
      if (room.winner && !room.flights.length) this.rooms.delete(id);
    }
  }
}

/**
 * Whether `tableId` is a flight of a room still being played. Such a table is never evicted
 * for having no viewers or humans: a bot-only flight still holds the field, and clearing it
 * left the room running with an empty flight that could never finish.
 */
export function holdsActiveFlight(room, tableId) {
  return !!room && !room.winner && Array.isArray(room.flights) && room.flights.some((flight) => flight.id === tableId);
}
