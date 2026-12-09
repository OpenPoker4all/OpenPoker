import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { ninePaidFinishGroup } from './nine-paid-order.mjs';

const receipt = JSON.parse(readFileSync(new URL('./fixtures/nine-paid.json', import.meta.url)));
function reconcile({ hands, ledger }) {
  const stacks = new Map();
  for (const tx of ledger.filter(tx => tx.amount < 0)) {
    assert.deepEqual([tx.kind, tx.currency, tx.amount], ['tourney_buyin', 'PLAY', -100]);
    stacks.set(tx.user_id, (stacks.get(tx.user_id) ?? 0) + 1000);
  }
  assert.equal(stacks.size, 9);
  const busted = [];
  for (const hand of hands) {
    const group = [];
    for (const player of JSON.parse(hand.players)) {
      const before = stacks.get(player.id);
      assert.equal(before - player.totalBet + player.win, player.stack);
      if (before > 0 && player.stack === 0) group.push({ id: player.id, before, seat: player.seat });
      stacks.set(player.id, player.stack);
    }
    assert.equal([...stacks.values()].reduce((a,b) => a+b, 0), 13000);
    busted.unshift(...ninePaidFinishGroup(group, JSON.parse(hand.meta).button));
  }
  const remaining = [...stacks].filter(([,stack]) => stack > 0);
  assert.equal(remaining.length, 1);
  assert.equal(busted.length, 8);
  const podium = [remaining[0][0], busted[0].id, busted[1].id];
  const awards = ledger.filter(tx => tx.amount > 0).sort((a,b) => b.amount-a.amount);
  assert.deepEqual(awards.map(tx => [tx.user_id,tx.amount,tx.currency]), podium.map((id,i) => [id,[650,390,260][i],'PLAY']));
}
test('nine paid entrants: replay every stack and the three finishing awards', () => reconcile(receipt));
test('swapping runner-up and third-place recipients fails despite unchanged total', () => {
  const wrong = structuredClone(receipt);
  const [a,b] = wrong.ledger.filter(tx => tx.kind === 'tourney_payout' && tx.amount > 0);
  [a.user_id,b.user_id] = [b.user_id,a.user_id];
  assert.throws(() => reconcile(wrong), assert.AssertionError);
});

test('equal-stack simultaneous busts rank clockwise after the button, across seat zero', () => {
  const group = [{id: 'far', before: 1000, seat: 1}, {id: 'near', before: 1000, seat: 7}, {id: 'larger', before: 1500, seat: 0}];
  assert.deepEqual(ninePaidFinishGroup(group, 6).map(p => p.id), ['larger', 'near', 'far']);
});
