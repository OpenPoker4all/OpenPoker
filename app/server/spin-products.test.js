import test from 'node:test';
import assert from 'node:assert/strict';
import { publicSpinProduct, spinProductOutcome } from './spin-products.js';
import { PokerTable } from './table.js';

const config = (key = 'native-5000') => ({ id: key, name: key, game: 'spingold',
  spin_product: key, min_buyin: key === 'native-5000' ? 500000 : 1000000,
  max_buyin: key === 'native-5000' ? 500000 : 1000000, seats: 3, sb: 10, bb: 20 });
const lastTicket = 99_999_999;

test('native wallet prices never reinterpret legacy or organizer table units', () => {
  assert.equal(publicSpinProduct({ ...config(), spin_product: null, min_buyin: 5000 }), null);
  assert.equal(publicSpinProduct({ ...config(), chip_economy: 1 }), null);
  assert.throws(() => publicSpinProduct({ ...config(), spin_product: 'unknown' }), /product/i);
  assert.throws(() => publicSpinProduct({ ...config(), min_buyin: 5000 }), /entry|buy-in/i);
  assert.throws(() => publicSpinProduct({ ...config(), seats: 6 }), /three|3/);
  const product = publicSpinProduct(config());
  assert.equal(product.entryRaw, 500000);
  assert.equal(product.actionSeconds, 12);
  assert.equal(Object.isFrozen(product.startingChipsByMultiplier), true);
});

test('the observed 5k/x2 draw separates a million wallet units from 300 poker chips', () => {
  const outcome = spinProductOutcome(publicSpinProduct(config()), lastTicket);
  assert.equal(outcome.buyIn, 500000);
  assert.equal(outcome.multiplier, 2);
  assert.equal(outcome.prizePool, 1000000);
  assert.deepEqual(outcome.prizes, [1000000, 0, 0]);
  assert.equal(outcome.startingChips, 300);
  assert.throws(() => spinProductOutcome(publicSpinProduct(config()), 5), /unobserved.*stack/i);
  assert.throws(() => spinProductOutcome(publicSpinProduct(config('native-10000')), lastTicket), /unobserved.*stack/i);
});

function nativeTable(ticket = lastTicket, hooks = {}) {
  const table = new PokerTable(config(), hooks);
  table.spinTicket = () => ticket;
  table.holdStart = true;
  // Human entry uses a waiting marker; the existing bot filler uses cfg.min_buyin.
  // Neither provisional amount may survive the draw into the first hand.
  for (let i = 0; i < 3; i++) table.sit({ id: i + 1, nick: `Bot${i}`, isBot: true }, i, i === 0 ? 1 : table.cfg.min_buyin);
  table.holdStart = false;
  return table;
}

test('draw assigns all three stacks before cards and blinds; unobserved stacks cannot deal', () => {
  let insured = 0;
  const table = nativeTable(lastTicket, { onSpinInsurance: () => { insured++; } });
  table.maybeStart();
  assert.equal(table.handNo, 1);
  assert.deepEqual(Object.values(table.handStartStack), [300, 300, 300]);
  assert.equal(table.occupiedSeats().reduce((n, s) => n + s.player.stack + s.player.totalBet, 0), 900);
  assert.deepEqual([table.sb, table.bb, table.actionTimeMs], [10, 20, 12000]);
  assert.equal(table.snapshotFor().spin.startingChips, 300);
  assert.equal(table.snapshotFor().spin.buyIn, 500000);
  assert.equal(insured, 1);
  const unknown = nativeTable(5, { onSpinInsurance: () => { insured++; } });
  assert.throws(() => unknown.maybeStart(), /unobserved.*stack/i);
  assert.equal(unknown.handNo, 0);
  assert.equal(unknown.spinStarted(), false);
  assert.equal(unknown.occupiedSeats().some(s => s.player.cards.length), false);
  assert.equal(insured, 1, 'no insurance settlement before a validated stack');
});

test('unsupported native draws stay fixed across reconnect/retry until every entrant cancels', () => {
  for (const unsupportedTicket of [0,5]) {
    const table = nativeTable();
    let samples = 0;
    table.spinTicket = () => ++samples === 1 ? unsupportedTicket : lastTicket;
    for (let retry = 0; retry < 3; retry++) {
      assert.throws(() => table.maybeStart(), /unobserved.*stack/i);
      assert.equal(table.handNo, 0);
      assert.equal(table.spinStarted(), false);
    }
    assert.equal(samples, 1, 'repeated joins must not reroll toward a supported multiplier');
    table.stand(3);
    assert.equal(table.resetSpinIfIdle(), false, 'one cancellation does not discard the shared draw');
    table.holdStart = true;
    table.sit({id:3,nick:'Replacement',isBot:true},2,1);
    table.holdStart = false;
    assert.throws(() => table.maybeStart(), /unobserved.*stack/i);
    assert.equal(samples, 1, 'a replacement entrant does not reroll the round');
    for (const id of [1,2,3]) table.stand(id);
    assert.equal(table.resetSpinIfIdle(), true, 'all entries cancelled explicitly ends the blocked round');
    table.holdStart = true;
    for (let i = 0; i < 3; i++) table.sit({id:i+1,nick:`Bot${i}`,isBot:true},i,1);
    table.holdStart = false;
    table.maybeStart();
    assert.equal(samples, 2);
    assert.equal(table.spinMultiplier, 2);
  }
});

test('the native x2 table plays with bots to its final hand without minting chips', () => {
  const hands = [];
  const saved = [];
  const table = nativeTable(lastTicket, { onHandSave: h => saved.push(structuredClone(h)), onHandComplete: ({ table: t }) => {
    if (!t.handNo) return;
    hands.push({ hand: t.handNo, total: t.occupiedSeats().reduce((n, s) => n + s.player.stack, 0) });
  } });
  table.maybeStart();
  for (let turn = 0; turn < 1000 && !table.spinWinner; turn++) {
    if (table.actor != null) assert.equal(table.act(table.actor, 'allin').ok, true);
    else table.tick(Math.max(Date.now(), table.nextHandAt, table.handClearAt) + 1);
  }
  assert.ok(table.spinWinner, 'bot game reaches its winner');
  assert.ok(hands.length > 0);
  assert.ok(hands.every(h => h.total === 900), JSON.stringify(hands));
  assert.ok(saved.length > 0);
  const carry = new Map([[1, 300], [2, 300], [3, 300]]);
  for (const hand of saved) {
    assert.deepEqual(hand.meta.spin, { productKey: 'native-5000', entryRaw: 500000,
      startingChips: 300, multiplier: 2, prizePool: 1000000, prizes: [1000000, 0, 0] });
    for (const player of hand.players) {
      assert.equal(player.stack + player.totalBet - player.win, carry.get(player.id),
        `hand ${hand.handNo} player ${player.id} carries the exact preceding stack`);
      carry.set(player.id, player.stack);
    }
    assert.equal([...carry.values()].reduce((a, b) => a + b), 900);
  }
  assert.equal(table.seatOf(table.spinWinner.id).player.stack, 900);
  assert.equal(table.spinWinner.prize, 1000000);
  assert.deepEqual(table.finished.map(f => f.place).sort(), [1, 2, 3]);
  assert.equal(table.resetSpinIfIdle(), true);
  assert.equal(table.snapshotFor().spin.startingChips, null);
});
