// What a running event still owes the players left when an administrator cancels it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { commitCancellation, legacyDealSettlement, runningCancellationRefunds, shareUnpaidBounty } from './tournament-cancel.js';
import { PokerTable } from './table.js';
import { TournamentRoom } from './tournament-room.js';

const POOL = 10_000;
const FEE = 80;
const three = [
  { id: 1, nick: 'A', stack: 50_000 },
  { id: 2, nick: 'B', stack: 30_000 },
  { id: 3, nick: 'C', stack: 20_000 },
];
const ladder = [{ place: 1, amount: 5_000 }, { place: 2, amount: 3_000 }, { place: 3, amount: 2_000 }];
const poolShares = (refunds) => refunds.reduce((sum, r) => sum + r.poolShare, 0);

test('after a deal by table vote only the reserve is still owed', () => {
  // Three finalists agreed a deal: 9,500 was credited at once and 500 is played for.
  const tableDeal = { status: 'made', reserve: 500, shares: [{ id: 1, amount: 4_200 }, { id: 2, amount: 3_000 }, { id: 3, amount: 2_300 }] };
  const refunds = runningCancellationRefunds({
    survivors: three, payouts: [{ place: 1, amount: 500 }], finished: [], poolFor: () => POOL, fee: FEE, tableDeal,
  });
  assert.equal(poolShares(refunds), 500, 'the shares already paid are not refunded a second time');
  assert.deepEqual(refunds.map((r) => r.poolShare), [250, 150, 100], 'the reserve follows the chips');
  assert.deepEqual(refunds.map((r) => r.feeRefund), [FEE, FEE, FEE]);
});

test('a deal made through the tournament controls is paid as agreed', () => {
  // A, B and C agreed 4,000 / 3,500 / 2,500. C has since busted and was paid their award.
  const mttDeal = { completed: { awards: [{ id: 1, amount: 4_000 }, { id: 2, amount: 3_500 }, { id: 3, amount: 2_500 }] } };
  const refunds = runningCancellationRefunds({
    survivors: three.slice(0, 2), payouts: ladder, finished: [{ id: 3, place: 3, payout: 2_500 }], poolFor: () => POOL, fee: FEE, mttDeal,
  });
  assert.deepEqual(refunds.map((r) => [r.id, r.poolShare]), [[1, 4_000], [2, 3_500]]);
  assert.equal(poolShares(refunds) + 2_500, POOL, 'the pool is paid out once, exactly');
  assert.equal(refunds[0].totalRefund, 4_000 + FEE);
});

test('in the money without a deal: paid places come off the pool and each survivor gets the next prize first', () => {
  const refunds = runningCancellationRefunds({
    survivors: three.slice(0, 2), payouts: ladder, finished: [{ id: 3, place: 3, payout: 2_000 }], poolFor: () => POOL, fee: FEE,
  });
  assert.equal(poolShares(refunds), 8_000);
  assert.ok(refunds.every((r) => r.poolShare >= 3_000), 'second place money is the floor');
});

test('before the money the pool is split without the guarantee top-up', () => {
  const asked = [];
  const refunds = runningCancellationRefunds({
    survivors: three, payouts: ladder.slice(0, 2), finished: [], fee: FEE,
    poolFor: (inTheMoney) => { asked.push(inTheMoney); return inTheMoney ? POOL : 6_000; },
  });
  assert.deepEqual(asked, [false]);
  assert.equal(poolShares(refunds), 6_000);
});

test('unpaid bounty money is shared evenly by the players still in, to the last chip', () => {
  const refunds = [1, 2, 3].map((id) => ({ id, bountyRefund: 50, totalRefund: 130 }));
  const shared = shareUnpaidBounty(refunds, 31);
  assert.deepEqual(shared.map((r) => [r.bountyRefund, r.totalRefund]), [[61, 141], [60, 140], [60, 140]]);
  assert.deepEqual(shareUnpaidBounty(refunds, 0), refunds);
  assert.deepEqual(shareUnpaidBounty(refunds, -5), refunds, 'an overdrawn reserve takes nothing from a refund');
  assert.deepEqual(shareUnpaidBounty([], 31), []);
});

test('nobody left means nothing to refund', () => {
  assert.deepEqual(runningCancellationRefunds({ survivors: [], payouts: ladder, finished: [], poolFor: () => POOL, fee: FEE }), []);
});

test('a real room: cancelling after an accepted table deal pays out the pool once', () => {
  const tables = new Map();
  const credited = [];
  let room;
  const ops = {
    table: (tid) => tables.get(tid) || null,
    createTable: ({ tableId, index, tournament: desc, seats }) => {
      const table = new PokerTable({ id: tableId, name: 'deal', game: 'holdem', sb: 50, bb: 100, seats: seats || 6,
        min_buyin: 10_000, max_buyin: 10_000, tournament: desc, flightIndex: index, tournamentId: 'deal-cancel' });
      table.hooks = { canStartHand: (tbl) => room.canStartHand(tbl), onTournamentBust: (tbl, info) => room.onBust(tbl.cfg.id, info) };
      tables.set(tableId, table);
      return table;
    },
    closeTable: (tid) => { tables.delete(tid); },
    creditDeal: (share) => credited.push(share),
    evictBot: () => false, broadcast: () => {}, notifyPlayer: () => {}, persistBust: () => {}, persistWinner: () => {},
  };
  room = new TournamentRoom({ id: 'deal-cancel', seats: 6, ops,
    tournament: { prizePool: POOL, entrants: 10, startingStack: 10_000, baseSb: 50, baseBb: 100, registrationClosesAt: Date.now() - 1000 } });
  const table = room.ensureFlight(1);
  table.holdStart = true;
  three.forEach((p, i) => table.sit({ id: p.id, nick: p.nick }, i, p.stack));
  const owed = room.payouts().slice(0, 3).reduce((sum, prize) => sum + prize.amount, 0);

  assert.equal(room.requestDeal(1).ok, true);
  for (const p of three) assert.equal(room.voteDeal(p.id, room.deal.id, true).ok, true);
  assert.equal(room.deal.status, 'made');
  const paidByDeal = credited.reduce((sum, share) => sum + share.amount, 0);
  assert.equal(paidByDeal + room.deal.reserve, owed, 'the deal pays everything except its reserve');

  const refunds = runningCancellationRefunds({
    survivors: room.alivePlayers(), payouts: room.payouts(), finished: room.finished, poolFor: () => POOL, fee: FEE,
    tableDeal: room.deal, mttDeal: room.mttDeal,
  });
  assert.equal(poolShares(refunds), room.deal.reserve);
  assert.equal(paidByDeal + poolShares(refunds), owed, 'deal shares plus refunds equal the money owed, not twice it');
});

test('an older format settles what a final-table deal fixed before its own entry refunds', () => {
  const none = legacyDealSettlement({ survivors: three });
  assert.deepEqual(none, { prizes: [], refunds: [] }, 'no deal: the entry refunds are all there is');

  // Through the tournament controls: each finalist still in is owed the award they agreed.
  const mttDeal = { completed: { awards: [{ id: 1, amount: 1_800 }, { id: 2, amount: 200 }, { id: 3, amount: 0 }] } };
  const agreed = legacyDealSettlement({ survivors: three.slice(0, 2), mttDeal });
  assert.deepEqual(agreed.prizes, [{ id: 1, amount: 1_800 }, { id: 2, amount: 200 }]);
  assert.deepEqual(agreed.refunds, []);

  // By table vote: the shares were paid when the deal was made; the reserve is split by chips.
  const tableDeal = { status: 'made', reserve: 500, shares: [{ id: 1, amount: 4_200 }, { id: 2, amount: 3_000 }, { id: 3, amount: 2_300 }] };
  const reserve = legacyDealSettlement({ survivors: three, tableDeal });
  assert.deepEqual(reserve.prizes, []);
  assert.deepEqual(reserve.refunds.map((r) => [r.id, r.totalRefund]), [[1, 250], [2, 150], [3, 100]]);
  assert.ok(reserve.refunds.every((r) => r.feeRefund === 0 && r.bountyRefund === 0), 'fee and bounty belong to the entry refunds');
});

test('a cancellation is written whole or not at all, and trying again pays nobody twice', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE ledger(user_id INTEGER, amount INTEGER, reference TEXT UNIQUE); CREATE TABLE event(status TEXT); INSERT INTO event VALUES (\'running\');');
  const refunds = [{ id: 1, totalRefund: 1_080 }, { id: 2, totalRefund: 1_080 }, { id: 3, totalRefund: 0 }];
  const credited = () => db.prepare('SELECT user_id, SUM(amount) total FROM ledger GROUP BY user_id ORDER BY user_id').all().map((row) => [row.user_id, row.total]);
  const finish = () => db.prepare("UPDATE event SET status='completed'").run();
  const write = (credit) => commitCancellation(db, { tournamentId: 'gg-event', run: '2026-12-03T18:00:00.000Z', refunds, credit, finish });
  const insert = (refund, reference) => db.prepare('INSERT OR IGNORE INTO ledger VALUES (?,?,?)').run(refund.id, refund.totalRefund, reference);

  // The second credit fails: the first must not stay behind for a retry to add to.
  assert.throws(() => write((refund, reference) => { if (refund.id === 2) throw new Error('wallet unavailable'); insert(refund, reference); }), /wallet unavailable/);
  assert.deepEqual(credited(), [], 'nothing was committed');
  assert.equal(db.prepare('SELECT status FROM event').get().status, 'running', 'the event is still to be cancelled');

  write(insert);
  assert.deepEqual(credited(), [[1, 1_080], [2, 1_080]], 'each player is refunded once; a zero refund writes nothing');
  assert.equal(db.prepare('SELECT status FROM event').get().status, 'completed');

  write(insert); // the same cancellation again
  assert.deepEqual(credited(), [[1, 1_080], [2, 1_080]], 'the references of this run stop a second credit');
  assert.deepEqual(db.prepare('SELECT reference FROM ledger ORDER BY user_id').all().map((row) => row.reference),
    ['cancel:gg-event:2026-12-03T18:00:00.000Z:1', 'cancel:gg-event:2026-12-03T18:00:00.000Z:2']);
  db.close();
});
