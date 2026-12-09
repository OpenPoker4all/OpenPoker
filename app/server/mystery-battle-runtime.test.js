import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MYSTERY_BATTLE_RULES,
  isMysteryBattle,
  mysteryBattleStage,
  mysteryBattleDescriptor,
  MYSTERY_BATTLE_ENVELOPES,
  mysteryBattlePayouts,
} from './mystery-battle-runtime.js';

test('Mystery Battle exposes the fixed Play Money live contract', () => {
  assert.deepEqual(MYSTERY_BATTLE_RULES, {
    idPrefix: 'play_mystery_battle', entrants: 18, rushSeats: 5, finalSeats: 9,
    deadlineMs: 10 * 60 * 1000, topEight: 8, places: 3, prizePool: 900, bountyPool: 756,
  });
  assert.equal(isMysteryBattle({ ruleset: 'play_mystery_battle' }), true);
  assert.equal(isMysteryBattle({ id: 'mbr-1', mode: 'MYSTERY' }), false);
});

test('final settlement has eight finite envelopes and exactly three placements', () => {
  assert.equal(MYSTERY_BATTLE_ENVELOPES.length, 8);
  assert.equal(MYSTERY_BATTLE_ENVELOPES.reduce((a, n) => a + n, 0), 756);
  assert.deepEqual(mysteryBattlePayouts(), [
    { place: 1, amount: 400 }, { place: 2, amount: 300 }, { place: 3, amount: 200 },
  ]);
});

test('stage keeps the top eight safe after the deadline', () => {
  const players = Array.from({ length: 18 }, (_, i) => ({ id: i + 1, rank: i + 1 }));
  assert.equal(mysteryBattleStage({ players, startedAt: 0, now: 1 }), 'rush');
  assert.equal(mysteryBattleStage({ players, startedAt: 0, now: MYSTERY_BATTLE_RULES.deadlineMs + 1 }), 'shootout');
  assert.equal(mysteryBattleStage({ players: players.slice(0, 9), startedAt: 0, now: 1 }), 'final');
});

test('descriptor makes the live room five-handed and final-table only bounty', () => {
  const d = mysteryBattleDescriptor({ id: 'play_mystery_battle', name: 'Mystery Battle', starting_stack: 1000, start_at: '2026-11-29T00:00:00.000Z' });
  assert.equal(d.seats, 5);
  assert.equal(d.finalTableSeats, 9);
  assert.equal(d.bounty, 0);
  assert.equal(d.mysteryBattle, true);
  assert.equal(d.registrationClosesAt, Date.parse('2026-11-29T00:00:00.000Z'));
});

test('Battle bounty notices preserve exact committed receipt recipients and odd chips',async()=>{
 const {settledBattleBounty}=await import('./mystery-battle-runtime.js');
 const a={shares:[{winnerId:2,winnerNick:'Two',amount:1},{winnerId:1,winnerNick:'One',amount:0}]};
 const rows=[{user_id:1,amount:39},{user_id:2,amount:40}];
 const notice=settledBattleBounty(a,rows);assert.deepEqual(notice.shares.map(s=>[s.winnerId,s.amount]),[[2,40],[1,39]]);assert.equal(notice.amount,79);assert.equal(notice.playChips,true);assert.equal(notice.mystery,true);
 assert.throws(()=>settledBattleBounty(a,[{user_id:2,amount:79}]),/recipients/);
 assert.throws(()=>settledBattleBounty(a,[{user_id:2,amount:40},{user_id:3,amount:39}]),/receipt/);
 assert.throws(()=>settledBattleBounty(a,[{user_id:2,amount:40.5},{user_id:1,amount:38.5}]),/whole-chip/);
});
