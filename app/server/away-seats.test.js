import test from 'node:test';
import assert from 'node:assert/strict';
import { awaySeatAnnouncements } from './away-seats.js';

const room = (id, { away = true, winner = null, seated = true } = {}) => ({
  id, winner, tournament: { name: `Event ${id}` },
  tableOf: (userId) => (seated && userId === 1 ? { cfg: { id: `${id}-t1` }, seatOf: () => ({ player: { away } }) } : null),
  flightIndexOf: () => 1,
});

test('a reconnecting player hears only about running events where their seat is untouched', () => {
  const rooms = [room('live'), room('playing', { away: false }), room('done', { winner: { satelliteWinners: [] } }), room('other', { seated: false })];
  assert.deepEqual(awaySeatAnnouncements(rooms, 1), [
    { type: 'tournament_started', id: 'live', name: 'Event live', tableId: 'live-t1', index: 1 },
  ]);
});
