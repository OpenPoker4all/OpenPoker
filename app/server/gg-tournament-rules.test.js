import test from 'node:test';
import assert from 'node:assert/strict';
import {
  GG_PAYOUT_BANDS,
  ggPayoutSharesBp,
  ggPaidPlaces,
  ggPayoutTable,
  ggBuyinSplit,
  ggPrizePool,
  shouldCloseLateRegAtItm,
  oceanKoMultiplier,
  oceanKoPayout,
  oceanKoSplit,
  buildMysteryEnvelopePool,
  drawMysteryEnvelope,
  mysteryPoolSummary,
  ggBlindLevels,
  ggLevelAt,
  nextBreakWindow,
  computeCancellationRefunds,
  computeMttIcmSplits,
  isDealAllowedForTournament,
  computeFftBlindAdjustment,
  fftSeatSelectionOrder,
  computeFftChessClockMs,
  ggBubbleProtectedPlaces,
  ggEarlyBirdBonusChips,
  canUnregisterEntry,
  resolvePhaseQualifiers,
  evaluateTimeLimitSurvival,
  FFT_CHESS_MIN_MS,
  FFT_CHESS_MAX_MS,
  fieldCanStart,
  minimumField,
  addToTopPlaces,
  outstandingBounty,
} from './gg-tournament-rules.js';

const sum = (arr) => arr.reduce((a, b) => a + b, 0);

test('G1: GG_PAYOUT_BANDS sum to 10000 bp and stay monotonic', () => {
  for (const band of GG_PAYOUT_BANDS) {
    assert.equal(sum(band.sharesBp), 10000);
    for (let i = 1; i < band.sharesBp.length; i += 1) {
      assert.ok(band.sharesBp[i - 1] >= band.sharesBp[i], `band ${band.minEntrants}-${band.maxEntrants} monotonic`);
    }
  }
  for (const entrants of [2, 5, 10, 20, 30, 50, 75, 120, 200, 500, 1000]) {
    const shares = ggPayoutSharesBp(entrants);
    assert.equal(sum(shares), 10000);
    const table = ggPayoutTable(entrants, 100_000);
    assert.equal(sum(table.map((r) => r.amount)), 100_000);
    for (let i = 1; i < table.length; i += 1) {
      assert.ok(table[i - 1].amount >= table[i].amount, `entrants=${entrants} monotonic`);
    }
  }
  // 200 entrants pays ~14% (~28 places)
  const paid200 = ggPaidPlaces(200);
  assert.ok(paid200 >= 24 && paid200 <= 32, `paid200=${paid200}`);
});

test('G10: Multi-seat satellite awards floor(pool/targetBuyin) seats and leftover cash', () => {
  const rows = ggPayoutTable(35, 3500, { mode: 'SATELLITE', ticket: '$1000 Main Event', targetBuyin: 1000 });
  assert.equal(rows.length, 4);
  assert.deepEqual(rows.slice(0, 3).map((r) => [r.place, r.ticket, r.amount]), [
    [1, '$1000 Main Event', 0],
    [2, '$1000 Main Event', 0],
    [3, '$1000 Main Event', 0],
  ]);
  assert.deepEqual(rows[3], { place: 4, amount: 500 });
  assert.equal(ggPaidPlaces(35, { mode: 'SATELLITE', prizePool: 3500, targetBuyin: 1000 }), 3);
});

test('G2: Fee is excluded from prize pool; PKO & Mystery split buyin cleanly', () => {
  // Standard 100+10 event with 10 entrants => 1000 pool (NOT 1100!)
  const std = { buyin: 100, fee: 10, gtd: 0, entrants: 10, mode: 'STANDARD' };
  assert.deepEqual(ggBuyinSplit(std), { prizeShare: 100, bountyShare: 0, fee: 10, totalCost: 110 });
  assert.equal(ggPrizePool(std), 1000);

  // Short Deck PKO 994 + 86 with 500 bounty => 494 prize share + 500 bounty + 86 fee
  const pko = { buyin: 994, fee: 86, bounty: 500, gtd: 0, entrants: 20, mode: 'BOUNTY' };
  assert.deepEqual(ggBuyinSplit(pko), { prizeShare: 494, bountyShare: 500, fee: 86, totalCost: 1080 });
  assert.equal(ggPrizePool(pko), 20 * 494);

  // Guarantee acts as floor unless dropped on early ITM close
  assert.equal(ggPrizePool({ buyin: 100, fee: 10, gtd: 5000, entrants: 10 }), 5000);
  assert.equal(ggPrizePool({ buyin: 100, fee: 10, gtd: 5000, entrants: 10 }, { dropGuarantee: true }), 1000);
});

test('G4/G5: Late registration closes when field hits paid places', () => {
  assert.equal(shouldCloseLateRegAtItm({ playersRemaining: 10, paidPlaces: 9, lateRegOpen: true }), false);
  assert.equal(shouldCloseLateRegAtItm({ playersRemaining: 9, paidPlaces: 9, lateRegOpen: true }), true);
  assert.equal(shouldCloseLateRegAtItm({ playersRemaining: 5, paidPlaces: 9, lateRegOpen: false }), false);
});

test('G8: Ocean KO spins weighted multipliers and splits 50% cash / 50% carried bounty', () => {
  assert.equal(oceanKoMultiplier(() => 0), 0.4);
  assert.equal(oceanKoMultiplier(() => 0.9999), 400);
  const res = oceanKoPayout(500, 2, () => 0.90); // 2x tier => 1000 total
  assert.equal(res.multiplier, 2);
  assert.equal(res.amount, 1000);
  assert.equal(res.cashAmount, 500);
  assert.equal(res.carryAmount, 500);
  assert.deepEqual(res.cashShares, [250, 250]);
  assert.deepEqual(res.bountyAdds, [250, 250]);
});

test('G9: Funded Mystery Bounty envelope pool sums exactly and draws without replacement', () => {
  const pool = buildMysteryEnvelopePool(10_000, 15);
  assert.equal(pool.envelopes.length, 15);
  assert.equal(sum(pool.envelopes), 10_000);
  const s0 = mysteryPoolSummary(pool);
  assert.equal(s0.remainingCount, 15);
  assert.equal(s0.remainingPool, 10_000);
  assert.ok(s0.highestRemaining > 10_000 / 15, 'top envelope exceeds average');

  let state = pool;
  let totalDrawn = 0;
  for (let i = 0; i < 15; i += 1) {
    const draw = drawMysteryEnvelope(state, () => 0);
    totalDrawn += draw.amount;
    state = draw.state;
  }
  assert.equal(totalDrawn, 10_000);
  assert.equal(state.envelopes.length, 0);
  assert.equal(state.drawn.length, 15);
  assert.equal(drawMysteryEnvelope(state).amount, 0);
});

test('G11/G12/G26: Named GGPoker blind structures include BB ante and 40 levels', () => {
  const reg = ggBlindLevels('regular', { startingStack: 10_000 });
  assert.equal(reg.length, 40);
  assert.equal(reg[0].bb, 100); // 100 BB deep
  assert.equal(reg[0].ante, 0);
  assert.equal(reg[1].ante, reg[1].bb); // BB ante from Level 2
  assert.equal(reg[1].anteMode, 'bb');

  const hyper = ggBlindLevels('hyper', { startingStack: 10_000 });
  assert.equal(hyper[0].bb, 200); // 50 BB deep
  assert.equal(hyper[0].minutes, 3);
  assert.equal(hyper[0].ante, 200); // BB ante from Level 1

  const aof = ggBlindLevels('aof_step');
  assert.deepEqual(aof[0], { level: 1, sb: 5, bb: 10, ante: 0, anteMode: 'none', minutes: 1, hands: 1 });
  assert.equal(aof[aof.length - 1].bb, 1000);

  // Safe level clamping
  assert.deepEqual(ggLevelAt('regular', 999, { startingStack: 10_000 }), reg[39]);
});

test('G13: Synchronized hourly :55 breaks and relative interval breaks', () => {
  const tSync = { break_every_min: 60, break_len_min: 5, break_sync_min: 55 };
  const before = Date.UTC(2026, 11, 1, 14, 50, 0);
  const wBefore = nextBreakWindow(tSync, before);
  assert.equal(wBefore.active, false);
  assert.equal(wBefore.startAt, Date.UTC(2026, 11, 1, 14, 55, 0));
  assert.equal(wBefore.endAt, Date.UTC(2026, 11, 1, 15, 0, 0));

  const during = Date.UTC(2026, 11, 1, 14, 57, 0);
  const wDuring = nextBreakWindow(tSync, during);
  assert.equal(wDuring.active, true);
  assert.equal(wDuring.endAt, Date.UTC(2026, 11, 1, 15, 0, 0));
});

test('G19: Cancellation refunds match GGPoker before-start, pre-ITM 50/50, and ITM rules', () => {
  const players = [
    { id: 1, nick: 'Big', stack: 30_000, bounty: 500 },
    { id: 2, nick: 'Small', stack: 10_000, bounty: 250 },
  ];
  // Before start
  const before = computeCancellationRefunds({ phase: 'before_start', survivors: players, buyinPerPlayer: 1000, feePerPlayer: 100 });
  assert.deepEqual(before.map((r) => r.totalRefund), [1100, 1100]);

  // Pre-ITM: 50% equal (5000 -> 2500 each) + 50% by chips (5000 -> 3750 / 1250) + fee + bounty
  const preItm = computeCancellationRefunds({ phase: 'pre_itm', survivors: players, collectedPool: 10_000, feePerPlayer: 100 });
  assert.equal(sum(preItm.map((r) => r.poolShare)), 10_000);
  assert.deepEqual(preItm.map((r) => r.poolShare), [6250, 3750]);
  assert.deepEqual(preItm.map((r) => r.totalRefund), [6850, 4100]);

  // ITM: nextPrize 3000 each (=6000) + remaining 4000 by chips (3000 / 1000)
  const itm = computeCancellationRefunds({ phase: 'itm', survivors: players, collectedPool: 10_000, feePerPlayer: 100, nextPrize: 3000 });
  assert.equal(sum(itm.map((r) => r.poolShare)), 10_000);
  assert.deepEqual(itm.map((r) => r.poolShare), [6000, 4000]);
});

test('G20: Malmuth-Harville ICM splits sum exactly to remaining pool and respect stack ordering', () => {
  const finalists = [
    { id: 1, nick: 'Leader', stack: 60_000 },
    { id: 2, nick: 'Mid', stack: 30_000 },
    { id: 3, nick: 'Short', stack: 10_000 },
  ];
  const prizes = [5000, 3000, 2000];
  const splits = computeMttIcmSplits(finalists, prizes);
  assert.equal(sum(splits.map((s) => s.amount)), 10_000);
  assert.ok(splits[0].amount > splits[1].amount && splits[1].amount > splits[2].amount);
  assert.ok(splits[2].amount > 2000, 'short stack earns above 3rd place minimum');
  assert.ok(splits[0].amount < 5000, 'leader earns below 1st place maximum');

  assert.equal(isDealAllowedForTournament({ mode: 'STANDARD' }), true);
  assert.equal(isDealAllowedForTournament({ mysteryBattle: true }), false);
  assert.equal(isDealAllowedForTournament({ game: 'spingold' }), false);
});

test('G22: Featured Final Table blind rollback, seat order, and chess clock', () => {
  const levels = ggBlindLevels('regular', { startingStack: 10_000 });
  // At level 15 (BB=2500), avg stack 50,000 is 20 BB (< 40 BB) -> rolls back to BB <= 1250 (level 12, BB=1200)
  const adj = computeFftBlindAdjustment(levels, 15, [60_000, 40_000]);
  assert.equal(adj.adjusted, true);
  assert.equal(adj.direction, 'rollback');
  assert.ok(adj.avgBb >= 40, `avgBb=${adj.avgBb}`);

  // Seat pick order: smallest stack first; tie -> later registrant picks first
  const order = fftSeatSelectionOrder([
    { id: 'a', stack: 50_000, registeredAt: 100 },
    { id: 'b', stack: 20_000, registeredAt: 100 },
    { id: 'c', stack: 20_000, registeredAt: 200 },
  ]);
  assert.deepEqual(order.map((p) => p.id), ['c', 'b', 'a']);

  // Chess clock clamps between 1 min and 15 min
  const low = computeFftChessClockMs({ remainingTimeBankMs: 0, totalChips: 100, sb: 500, bb: 1000, ante: 1000, playersCount: 9 });
  assert.equal(low, FFT_CHESS_MIN_MS);
  const high = computeFftChessClockMs({ remainingTimeBankMs: 0, totalChips: 50_000_000, sb: 50, bb: 100, ante: 100, playersCount: 2 });
  assert.equal(high, FFT_CHESS_MAX_MS);
});

test('G24/G25/Phased/Survival helpers enforce exact rules', () => {
  assert.equal(ggBubbleProtectedPlaces(9), 0);
  assert.equal(ggBubbleProtectedPlaces(10), 1);
  assert.equal(ggBubbleProtectedPlaces(100), 2);
  assert.equal(ggBubbleProtectedPlaces(1000), 4);
  assert.equal(ggBubbleProtectedPlaces(10000), 10);
  assert.equal(ggEarlyBirdBonusChips(10_000, 10), 1000);

  const start = Date.UTC(2026, 11, 1, 20, 0, 0);
  assert.equal(canUnregisterEntry({ tournament: { status: 'registering', start_at: new Date(start).toISOString(), unreg_cutoff_min: 2 }, entry: { locked: true }, now: start - 600_000 }).ok, false);
  assert.equal(canUnregisterEntry({ tournament: { status: 'registering', start_at: new Date(start).toISOString(), unreg_cutoff_min: 2 }, entry: {}, now: start - 60_000 }).ok, false);
  assert.equal(canUnregisterEntry({ tournament: { status: 'registering', start_at: new Date(start).toISOString(), unreg_cutoff_min: 2 }, entry: {}, now: start - 300_000 }).ok, true);

  const qualBest = resolvePhaseQualifiers([
    { userId: 1, nick: 'A', stack: 25_000, bounty: 500 },
    { userId: 1, nick: 'A', stack: 42_000, bounty: 800 },
    { userId: 2, nick: 'B', stack: 30_000, bounty: 500 },
  ], 'best');
  assert.deepEqual(qualBest.map((q) => [q.userId, q.stack, q.flights]), [[1, 42_000, 2], [2, 30_000, 1]]);

  const qualCombine = resolvePhaseQualifiers([
    { userId: 1, nick: 'A', stack: 25_000, bounty: 500 },
    { userId: 1, nick: 'A', stack: 42_000, bounty: 800 },
  ], 'combine');
  assert.deepEqual(qualCombine.map((q) => [q.userId, q.stack, q.bounty]), [[1, 67_000, 1300]]);

  const surv = evaluateTimeLimitSurvival([
    { id: 1, stack: 50_000, bounty: 500 },
    { id: 2, stack: 20_000, bounty: 300 },
    { id: 3, stack: 10_000, bounty: 200 },
  ], 2);
  assert.deepEqual(surv.survivors.map((p) => p.id), [1, 2]);
  assert.equal(surv.rolledBounties, 200);
});

test('an ICM deal among nine finalists never offers more than the remaining prizes', () => {
  // Sixteen entries pay four places; nine finalists agree a deal.
  const prizes = [31_500, 19_500, 13_500, 10_500];
  const stacks = [160_350, 48_000, 31_000, 22_000, 19_800, 14_000, 11_000, 8_850, 5_000];
  const players = stacks.map((stack, i) => ({ id: i + 1, nick: 'P' + (i + 1), stack }));
  const splits = computeMttIcmSplits(players, prizes);
  assert.equal(splits.reduce((sum, s) => sum + s.amount, 0), 75_000, 'the split is exactly the pool');
  for (let i = 1; i < splits.length; i += 1) assert.ok(splits[i - 1].amount >= splits[i].amount, 'a bigger stack is never offered less');
  assert.ok(splits[0].amount > splits.at(-1).amount * 5, 'the chip leader is not offered the short stack\'s share');
  assert.ok(splits[0].amount < prizes[0], 'nobody is offered more than first prize');
});

test('an event starts only with enough players who will actually be seated', () => {
  assert.equal(fieldCanStart({ registrants: 2 }), true);
  assert.equal(fieldCanStart({ registrants: 1 }), false);
  // Two entered, but one already plays four tournaments and is not seated at a fifth: the other
  // would sit alone at a table that can never deal.
  assert.equal(fieldCanStart({ registrants: 2, notSeated: 1 }), false);
  assert.equal(fieldCanStart({ registrants: 3, notSeated: 1 }), true);
  assert.equal(fieldCanStart({ registrants: 1, botsMayFill: true }), true, 'a free house event fills its table with bots');
  assert.equal(fieldCanStart({ registrants: 5, notSeated: 9 }), false, 'never a negative field');
});

test('money added to a ladder goes to its top places in proportion, to the last chip', () => {
  const ladder = [{ place: 1, amount: 5_000 }, { place: 2, amount: 3_000 }, { place: 3, amount: 2_000 }];
  const grown = addToTopPlaces(ladder, 600, 2);
  assert.deepEqual(grown.map((prize) => prize.amount), [5_375, 3_225, 2_000]);
  assert.deepEqual(ladder.map((prize) => prize.amount), [5_000, 3_000, 2_000], 'the input is not changed');
  assert.equal(addToTopPlaces(ladder, 1_001, 3).reduce((sum, prize) => sum + prize.amount, 0), 11_001, 'nothing is lost to rounding');
  assert.deepEqual(addToTopPlaces(ladder, 0, 2), ladder);
  assert.deepEqual(addToTopPlaces(ladder, 300, 9).map((prize) => prize.amount), [5_150, 3_090, 2_060], 'more places than the ladder has');
  assert.deepEqual(addToTopPlaces([], 300, 2), []);
});

test('what a knockout still owes after a restart follows the drawn total, not the original bounty', () => {
  // Progressive knockout: half the 500 bounty was paid in cash, the other half is still owed.
  assert.equal(outstandingBounty({ head: 500, paid: 250 }), 250);
  // Ocean KO with a 0.5x draw: the knockout is worth 250, 125 was paid, 125 is owed (not 375).
  assert.equal(outstandingBounty({ head: 500, paid: 125, drawnTotal: 250 }), 125);
  // Ocean KO with a 4x draw: worth 2,000, 1,000 paid, 1,000 owed (not nothing).
  assert.equal(outstandingBounty({ head: 500, paid: 1_000, drawnTotal: 2_000 }), 1_000);
  // Nothing was drawn or paid before the stop: the bounty itself is owed.
  assert.equal(outstandingBounty({ head: 500, paid: 0 }), 500);
  assert.equal(outstandingBounty({ head: 500, paid: 900 }), 0, 'never negative');
});

test('an Ocean KO of a known total splits into cash and carry like a fresh draw of that total', () => {
  assert.deepEqual(oceanKoSplit(250, 2), { amount: 250, cashAmount: 125, carryAmount: 125, cashShares: [63, 62], bountyAdds: [63, 62] });
  const drawn = oceanKoPayout(500, 3, () => 0.5);
  const { multiplier, ...split } = drawn;
  assert.deepEqual(split, oceanKoSplit(drawn.amount, 3));
});

test('the Mystery pool summary lists each envelope value with how many are left', () => {
  const s = mysteryPoolSummary({ envelopes: [500, 100, 100, 2000, 100], drawn: [500, 100] });
  assert.deepEqual(s.tiers, [
    { value: 2000, left: 1, total: 1 },
    { value: 500, left: 1, total: 2 },
    { value: 100, left: 3, total: 4 },
  ]);
  assert.deepEqual(mysteryPoolSummary({ envelopes: [], drawn: [300] }).tiers, [{ value: 300, left: 0, total: 1 }]);
});

test("an organizer satellite needs enough entries to fund one seat before it may start", () => {
  const sat = { mode: 'SATELLITE', owner_id: 7, buyin: 100, target_buyin: 1100 };
  assert.equal(minimumField(sat), 11);
  assert.equal(minimumField({ ...sat, buyin: 1100 }), 2, 'never below two players');
  assert.equal(minimumField({ ...sat, buyin: 500 }), 3);
  assert.equal(minimumField({ ...sat, owner_id: null }), 2, 'house satellites keep the usual minimum');
  assert.equal(minimumField({ ...sat, mode: 'STANDARD' }), 2);
  assert.equal(minimumField({ ...sat, buyin: 0 }), 2, 'a freeroll satellite funds nothing from entries');
});
