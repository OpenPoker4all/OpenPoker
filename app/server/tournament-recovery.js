// Only the background sweep can retry a missed deal. Never replay a hand,
// reconstruct stacks, override a hold or settle a prize from a health alert.
export function tournamentRecovery() {
  const observations = new WeakMap();
  let generation = 0;
  return (alerts, getRoom, now = Date.now()) => {
    generation++;
    const attempts = [];
    for (const { id, reason } of alerts) {
      if (reason !== 'No first hand' && reason !== 'No hand for five minutes') continue;
      try {
        const room = getRoom(id);
        if (!room || room.winner || room.adminPaused || room.handForHand || room.dealPaused || room.reseating || room.flipping ||
            room.anyHandInProgress() || room.anyHandPending() || room.pendingBusts().length || room.rebuyUndecided()) continue;
        for (const flight of room.flights) {
          const table = room.ops.table(flight.id);
          if (!table || table.cfg.tournamentId !== id || table.financialError || table.holdStart ||
              table.nextHandAt || !['idle','ended'].includes(table.street) ||
              table.readySeats().length < 2) continue;
          const previous = observations.get(table);
          if (previous?.hand === table.handNo && previous.attempted) continue;
          if (!previous || previous.hand !== table.handNo || previous.generation !== generation-1 ||
              now-previous.at > 65000) {
            observations.set(table, { hand:table.handNo, at:now, generation });
            continue;
          }
          previous.generation = generation;
          // canStartHand consumes the hand-for-hand turn. Leave that gate to
          // the table itself and never advance a seat pick from the watchdog.
          if (now-previous.at < 30000 || room.tournament.fft?.seatPickActive ||
              room.tournament.activeBreak?.endAt > now || room.tournament.goBreak?.until > now ||
              room.mttDealHolds(now)) continue;
          previous.attempted = true;
          attempts.push({id, flight:flight.id, hand:table.handNo});
          table.maybeStart();
          break;
        }
      } catch (error) {
        console.error('Tournament retry failed', id, error.message);
      }
    }
    return attempts;
  };
}
