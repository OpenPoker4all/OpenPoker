// The "your tournament started" messages a player gets when they reconnect: one per running
// event where they still have an untouched (away) seat. A finished event is skipped, since a
// satellite's survivors stay seated until the room is pruned.
export function awaySeatAnnouncements(rooms, userId) {
  const out = [];
  for (const room of rooms) {
    if (room.winner) continue;
    const table = room.tableOf(userId);
    if (!table?.seatOf(userId)?.player?.away) continue;
    out.push({ type: 'tournament_started', id: room.id, name: room.tournament.name, tableId: table.cfg.id, index: room.flightIndexOf(table.cfg.id) });
  }
  return out;
}
