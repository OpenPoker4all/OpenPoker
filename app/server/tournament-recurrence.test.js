import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY_MS, canTopUpWithBots, houseEventAction, isHouseEvent, nextDailyStart } from './tournament-recurrence.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const H = 3_600_000;
const row = (over) => ({ id: 't1', status: 'registering', start_at: new Date(NOW - H).toISOString(), private: 0, owner_id: null, chip_economy: 0, ...over });

test('only public, unowned, play-money, non-demo events are house events', () => {
  assert.equal(isHouseEvent(row()), true);
  assert.equal(isHouseEvent(row({ private: 1 })), false);
  assert.equal(isHouseEvent(row({ owner_id: 7 })), false);
  assert.equal(isHouseEvent(row({ chip_economy: 1 })), false);
  assert.equal(isHouseEvent(row({ id: 'showcase-nlh-1' })), false);
});

test('format-owned and play-rotation events keep their own fresh-ID schedule and completed histories',()=>{
 for(const ruleset of ['play_flip_go','play_mystery_battle','play_target_satellite','play_short_deck_pko']){
  const t=row({id:'play-rotation-test',ruleset,status:'completed'});
  assert.equal(isHouseEvent(t),false,ruleset);
  assert.equal(houseEventAction(t,{now:NOW,registrants:0,humansSeated:0,roomLoaded:false}),null,ruleset);
 }
 const ggRotation = row({ id: 'play-rotation-999999', ruleset: '', play_money: 1, payout_curve: 'gg', status: 'completed' });
 assert.equal(isHouseEvent(ggRotation), false, 'GG-curve rotation events must not recur under isHouseEvent');
 assert.equal(houseEventAction(ggRotation, { now: NOW, registrants: 0, humansSeated: 0, roomLoaded: false }), null);
});

test('the next daily start keeps the time of day and lands after now', () => {
  const long = new Date(NOW - 18 * DAY_MS + 3 * H).toISOString(); // 18 days ago at 15:00
  assert.equal(nextDailyStart(long, NOW), new Date(NOW + 3 * H).toISOString());
  const earlier = new Date(NOW - 2 * H).toISOString();
  assert.equal(nextDailyStart(earlier, NOW), new Date(NOW - 2 * H + DAY_MS).toISOString());
  const future = new Date(NOW + H).toISOString();
  assert.equal(nextDailyStart(future, NOW), future);
});

test('a due event with registrants starts; with none it moves to tomorrow', () => {
  assert.equal(houseEventAction(row(), { now: NOW, registrants: 1, humansSeated: 0 }), 'start');
  assert.equal(houseEventAction(row(), { now: NOW, registrants: 0, humansSeated: 0 }), 'reschedule');
  assert.equal(houseEventAction(row({ start_at: new Date(NOW + H).toISOString() }), { now: NOW, registrants: 0, humansSeated: 0 }), null);
});

test('a running event that never had a player goes back to registering', () => {
  const running = row({ status: 'running' });
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 0 }), 'reschedule');
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 0, hadHumans: false, roomLoaded: true }), 'reschedule');
  assert.equal(houseEventAction(running, { now: NOW, registrants: 1, humansSeated: 1 }), null);
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 1 }), null);
});

test('hosted, private, Cash Chip and demo events are never touched', () => {
  for (const over of [{ owner_id: 3 }, { private: 1 }, { chip_economy: 1 }, { id: 'showcase-plo-2' }]) {
    assert.equal(houseEventAction(row(over), { now: NOW, registrants: 0, humansSeated: 0 }), null);
  }
});

test('a running event whose real players are all out is closed, never rescheduled', () => {
  const running = row({ status: 'running' });
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 0, hadHumans: true, roomLoaded: true }), 'complete');
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 0, hadHumans: true, roomLoaded: false }), null, 'unloaded room is not judged');
  assert.equal(houseEventAction(running, { now: NOW, registrants: 0, humansSeated: 1, hadHumans: true, roomLoaded: true }), null);
});

test('bots top up only free house events with nothing at stake', () => {
  assert.equal(canTopUpWithBots(row(), 0), true);
  assert.equal(canTopUpWithBots(row({ gtd: 500 }), 500), false, 'guarantee');
  assert.equal(canTopUpWithBots(row(), 300), false, 'buy-in pool');
  assert.equal(canTopUpWithBots(row({ mode: 'SATELLITE' }), 0), false, 'satellite seat');
  assert.equal(canTopUpWithBots(row({ bounty: 50 }), 0), false, 'bounties');
  assert.equal(canTopUpWithBots(row({ owner_id: 4 }), 0), false, 'hosted event');
});

test('a completed event repeats once its results room has closed', () => {
  const done = row({ status: 'completed', start_at: new Date(NOW - 5 * H).toISOString() });
  assert.equal(houseEventAction(done, { now: NOW, registrants: 0, humansSeated: 0, roomLoaded: false }), 'recur');
  assert.equal(houseEventAction(done, { now: NOW, registrants: 0, humansSeated: 0, roomLoaded: true }), null, 'results still on show');
  assert.equal(houseEventAction({ ...done, owner_id: 3 }, { now: NOW, registrants: 0, humansSeated: 0 }), null, 'hosted events never recur');
});
