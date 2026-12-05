import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/rotation-20261129.json' with { type: 'json' };
import { replayHoldem } from '../test-support/replay-rotation-hand.js';
import { resolveFlipBoards } from './flip.js';
import { settleTargetStack } from './target-stack.js';

function replayEvent(event) {
  const stacks = new Map(event.ledger.filter(r=>r.kind==='tourney_buyin').map(r=>[r.user_id,1000]));
  for (const hand of event.hands) {
    const key = hand.hand_id;
    const flip = hand.flipRound;
    if (flip) {
      for (const p of flip.seats) assert.equal(stacks.get(p.id),p.stack,key);
      const round = resolveFlipBoards(flip.seats,flip.boards,flip.discarded);
      assert.deepEqual(round.gains,hand.result.winners,key);
      assert.deepEqual(round.returns,hand.result.returns,key);
      assert.equal(round.pot,hand.pot,key);
      const survivors = new Map(round.winners.map(p=>[p.id,p.stack]));
      for (const p of hand.players) {
        const stack = survivors.get(p.id) ?? 0;
        assert.equal(stack,p.stack,key+' player '+p.id);
        stacks.set(p.id,stack);
      }
      continue;
    }
    const table = replayHoldem(hand,stacks);
    const awards = rows => rows.map(({id,amount,potIndex})=>[id,amount,potIndex]);
    assert.deepEqual(awards(table.result.winners),awards(hand.result.winners),key);
    assert.equal(table.result.pot,hand.pot,key);
    for (const p of hand.players.filter(p=>p.inHand)) {
      const actual = table.seats[p.seat].player;
      assert.equal(actual.winAmount,p.win,key+' award to '+p.id);
      assert.equal(actual.stack,p.stack,key+' closing stack '+p.id);
      stacks.set(p.id,actual.stack);
    }
    if (event.id.endsWith('997763')) {
      const participants = hand.players.slice().sort((a,b)=>(a.seat-table.button+5)%6-(b.seat-table.button+5)%6);
      const result = settleTargetStack(participants,1800);
      const q = hand.meta.qualification;
      assert.deepEqual(result.awards,q?.awards ?? [],key);
      assert.deepEqual(result.transfers,q?.transfers ?? [],key);
      assert.equal(result.unassigned,q?.unassigned ?? 0,key);
      assert.equal(result.removed,q?.removed ?? 0,key);
      for (const p of result.players) stacks.set(p.id,p.stack);
    }
  }
}


test('rotation fixture replays production pots, ranks, Flip boards, stacks, and credits', () => {
  assert.deepEqual(fixture.map((event) => event.hands.length), [17, 101, 5]);
  const ids = fixture.flatMap((event) => event.hands.map((hand) => hand.hand_id));
  assert.equal(new Set(ids).size, ids.length, 'hand ids must be unique');
  for (const event of fixture) {
    const byTable = new Map();
    for (const hand of event.hands) {
      const numbers = byTable.get(hand.table_id) || [];
      numbers.push(hand.hand_no);
      byTable.set(hand.table_id, numbers);
    }
    for (const [table, numbers] of byTable) {
      assert.deepEqual(numbers, Array.from({ length: numbers.length }, (_, i) => i + 1), `${event.id}/${table} hand numbers`);
    }
  }
  for (const event of fixture) replayEvent(event);
});

test('rotation replay rejects a chip award sent to the wrong recipient', () => {
  const event = structuredClone(fixture[0]);
  const winner = event.hands.find((h) => h.result?.winners?.length)?.result.winners[0];
  winner.id = event.hands[0].players.find((p) => p.id !== winner.id).id;
  assert.throws(() => replayEvent(event), {code:'ERR_ASSERTION'});
});
