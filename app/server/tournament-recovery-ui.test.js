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

test('only an interrupted tournament deal on a replacement table needs a void notice', async () => {
  const { replayedHand } = await import('../src/lib/tournamentRecovery.ts');
  const before = { id: 'flight', tournament: { id: 'cup' }, tableEpoch: 'old', handNo: 3, street: 'flop' };
  const after = { ...before, street: 'preflop', tableEpoch: 'new' };
  assert.equal(replayedHand(before, after), 3);
  assert.equal(replayedHand(after, after), null);
  assert.equal(replayedHand(null, after), null);
  assert.equal(replayedHand(before, { ...after, handNo: 4 }), null);
  assert.equal(replayedHand({ ...before, street: 'ended' }, after), null);
  assert.equal(replayedHand(before, { ...after, id: 'moved' }), null);
  assert.equal(replayedHand(before, { ...after, tournament: null }), null);
});

test('satellite results and pending rebuy finishes describe the personal outcome', async () => {
  const { finishStatus } = await import('../src/lib/tournamentRecovery.ts');
  assert.match(finishStatus({ provisional: true }), /pending/i);
  assert.match(finishStatus({ seatStatus: 'registered' }), /registered/i);
  assert.match(finishStatus({ seatStatus: 'target_unavailable' }), /pending/i);
  assert.match(finishStatus({ seatStatus: 'converted' }), /value ticket/i);
  assert.equal(finishStatus({}), null);
});
