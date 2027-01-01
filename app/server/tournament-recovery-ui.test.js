import test from 'node:test';
import assert from 'node:assert/strict';
import { lobbyChange, recoveredChampion } from '../src/lib/tournamentRecovery.ts';

test('a new edition or satellite finish refreshes membership and wallet once', () => {
  const event = { start_at: 'today', status: 'registering' };
  assert.equal(lobbyChange(event, { ...event }), false);
  assert.equal(lobbyChange(event, { ...event, start_at: 'tomorrow' }), true);
  assert.equal(lobbyChange(event, { ...event, status: 'completed' }), true);
  assert.equal(lobbyChange({ ...event, run_id: 'a' }, { ...event, run_id: 'b' }), true);
});

test('only the returning champion recovers a missed win from the initial snapshot', () => {
  const winner = { id: 8, prize: 294, nick: 'Champion' };
  assert.equal(recoveredChampion(true, winner, 8), winner);
  assert.equal(recoveredChampion(true, winner, 9), null);
  assert.equal(recoveredChampion(false, winner, 8), null);
  assert.equal(recoveredChampion(true, null, 8), null);
});
