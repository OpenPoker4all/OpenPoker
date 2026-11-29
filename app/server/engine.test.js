import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDeck, score5, compareScores, bestHoldem, bestOmaha } from './poker.js';
import { PokerTable } from './table.js';

const C = (s) => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });

function player(id, nick, stack, totalBet, cards, folded = false) {
  return {
    id, nick, avatar: '', stack, isBot: false, sittingOut: false, disconnected: false,
    inHand: true, folded, allIn: false, bet: 0, totalBet, cards, acted: true,
    reveal: false, lastAction: null, winAmount: 0, seat: 0, timeBank: 30,
    joinedAt: Date.now(), handsPlayed: 0, won: 0,
  };
}

function tableWith(players, cfg = {}) {
  const t = new PokerTable({ id: 'test', name: 'Test', game: 'holdem', sb: 50, bb: 100, seats: players.length, min_buyin: 100, max_buyin: 100000, ...cfg });
  players.forEach((p, i) => { p.seat = i; t.seats[i].player = p; });
  t.pot = players.reduce((a, p) => a + p.totalBet, 0);
  t.street = 'river';
  t.handNo = 1;
  return t;
}

test('deck has 52 unique cards, short deck has 36', () => {
  const d = makeDeck();
  assert.equal(d.length, 52);
  assert.equal(new Set(d.map((c) => c.r + c.s)).size, 52);
  assert.equal(makeDeck(true).length, 36);
});

test('hand ranking is ordered correctly', () => {
  const royal = score5(['As', 'Ks', 'Qs', 'Js', 'Ts'].map(C));
  const quads = score5(['Ah', 'Ad', 'Ac', 'As', 'Kd'].map(C));
  const full = score5(['Kh', 'Kd', 'Kc', '2s', '2d'].map(C));
  const flush = score5(['Ah', 'Th', '7h', '4h', '2h'].map(C));
  const straight = score5(['9s', '8d', '7c', '6h', '5s'].map(C));
  const wheel = score5(['As', '2d', '3c', '4h', '5s'].map(C));
  assert.ok(compareScores(royal, quads) > 0);
  assert.ok(compareScores(quads, full) > 0);
  assert.ok(compareScores(full, flush) > 0);
  assert.ok(compareScores(flush, straight) > 0);
  assert.ok(compareScores(straight, wheel) > 0);
});

test('bestHoldem selects the best five of seven', () => {
  const best = bestHoldem(['As', 'Ks'].map(C), ['Qs', 'Js', 'Ts', '2d', '3c'].map(C));
  assert.equal(best.name, 'Royal Flush');
});

test('bestOmaha uses exactly two hole cards and three board cards', () => {
  const best = bestOmaha(['As', 'Ks', '2d', '3c'].map(C), ['Qs', 'Js', 'Ts', '9d', '8c'].map(C));
  assert.equal(best.name, 'Royal Flush');
  const noFalseRoyal = bestOmaha(['As', '2d', '3c', '4h'].map(C), ['Ks', 'Qs', 'Js', 'Ts', '9d'].map(C));
  assert.notEqual(noFalseRoyal.name, 'Royal Flush');
});

test('rake is floored at 5% and capped by rakeCap (default 300)', () => {
  const t = tableWith([player(1, 'A', 1000, 0, [])], { seats: 1 });
  assert.equal(t.computeRake(1000), 50);
  assert.equal(t.computeRake(1010), 50);
  assert.equal(t.computeRake(10000), 300);
  const capped = tableWith([player(1, 'A', 1000, 0, [])], { seats: 1, rakeCap: 120 });
  assert.equal(capped.computeRake(10000), 120);
  const high = tableWith([player(1, 'A', 1000, 0, [])], { seats: 1, bb: 2000 });
  assert.equal(high.computeRake(100000), 300);
  const zero = tableWith([player(1, 'A', 1000, 0, [])], { seats: 1, rakeCap: 0 });
  assert.equal(zero.computeRake(10000), 300);
});

test('each organizer rake percentage floors whole chips and respects the per-hand cap and no-flop rule', () => {
  for (const rakePercent of [2, 3, 4, 5]) {
    const table = tableWith([player(1, 'A', 1000, 0, [])], { seats: 1, rakePercent, rakeCap: 70 });
    assert.equal(table.computeRake(1010), rakePercent * 10);
    assert.equal(table.computeRake(10000), 70);
    assert.equal(table.rakeFor(1000), 0);
    table.board = ['As', 'Kh', '2d'].map(C);
    assert.equal(table.rakeFor(1000), rakePercent * 10);
  }
});

test('showdown builds side pots and conserves chips', () => {
  const p1 = player(1, 'Short', 1000, 300, ['As', 'Ks'].map(C));
  const p2 = player(2, 'Big', 1000, 1000, ['Ah', 'Ad'].map(C));
  const p3 = player(3, 'Folded', 1000, 300, ['2c', '3c'].map(C), true);
  const t = tableWith([p1, p2, p3]);
  t.board = ['Qs', 'Js', 'Ts', '2d', '3c'].map(C);
  t.doShowdown();
  // The 700 only Big paid into goes straight back to Big and is not raked (native
  // net-pot-display); the 900 main pot minus 5% rake (45) goes to the royal flush.
  assert.equal(p1.stack, 1855);
  assert.equal(p2.stack, 1700);
  assert.equal(p3.stack, 1000);
  assert.equal(t.rake, 45);
  assert.equal(p1.stack + p2.stack + p3.stack + t.rake, 3000 + 300 + 1000 + 300);
});

test('uncontested pot is raked and awarded to the last player', () => {
  const p1 = player(1, 'Winner', 800, 200, []);
  const p2 = player(2, 'Folder', 800, 200, [], true);
  const t = tableWith([p1, p2]);
  t.pot = 400;
  t.board = ['Qs', 'Js', '2d'].map(C);
  t.finishByFold(t.seats[0]);
  assert.equal(t.rake, 20);
  assert.equal(p1.stack, 1180);
  assert.equal(p1.stack + p2.stack + t.rake, 2000);
});

test('tournament winner receives the paid share of the prize pool exactly once and fires the hook once', () => {
  let paid = 0;
  let ends = 0;
  const p = player(1, 'Winner', 1000, 0, []);
  const t = tableWith([p], { seats: 1, tournament: { prizePool: 3000, entrants: 7 } }); // 7-9 entrants pay 3: 1st gets 6/11
  t.hooks = {
    onTournamentEnd: () => { ends++; paid++; },
    onHandComplete: () => { throw new Error('should not fire'); },
  };
  t.awardTournamentWinner();
  assert.equal(t.tournament.winner.prize, 1637);
  assert.equal(p.stack, 2637);
  assert.equal(paid, 1);
  assert.equal(ends, 1);
});


test('a 3-player field pays only the winner: places 2 and 3 get nothing', () => {
  const p1 = player(1, 'Winner', 1000, 0, []);
  const p2 = player(2, 'Second', 0, 0, []);
  const p3 = player(3, 'Third', 0, 0, []);
  const t = tableWith([p1, p2, p3], { seats: 3, tournament: { prizePool: 3000 } });
  t.street = 'ended';
  t.nextHandAt = 1;
  const payouts = [];
  let endPrize = 0;
  t.hooks = {
    onTournamentPayout: (_table, p) => payouts.push(p),
    onTournamentEnd: (_table, w) => { endPrize = w.prize; },
  };
  t.tick(2);
  assert.deepEqual(payouts.map((p) => [p.place, p.payout]), [[2, 0], [3, 0]]);
  assert.equal(endPrize, 3000);
});


test('single-table tournament placement uses starting stacks, then button order', () => {
  for (const [secondStack, expected] of [[500, [1, 2]], [1000, [2, 1]]]) {
    const players = [1, 2, 3, 4].map(id => player(id, String(id), id <= 2 ? 0 : 2000, 0, []));
    const table = tableWith(players, { seats: 4, tournament: { prizePool: 4000 } });
    table.button = 0;
    table.handStartStack = { 1: 1000, 2: secondStack, 3: 1000, 4: 1000 };
    table.street = 'ended';
    table.nextHandAt = 1;
    const places = [];
    table.hooks = { onTournamentBust: (_table, result) => places.push([result.id, result.place]) };
    table.tick(2);
    assert.deepEqual(places, [[expected[0], 3], [expected[1], 4]]);
  }
});

test('elimination bust fires onSeatBusted before the seat is cleared', () => {
  const p1 = player(1, 'Spin winner', 1000, 0, []);
  const p2 = player(2, 'Busted A', 0, 0, []);
  const p3 = player(3, 'Busted B', 0, 0, []);
  const t = tableWith([p1, p2, p3], { seats: 3, game: 'spingold' });
  t.street = 'ended';
  t.nextHandAt = 1;
  const busted = [];
  t.hooks = { onSeatBusted: (_table, p) => busted.push(p.id), onHandComplete: () => {} };
  t.tick(2);
  assert.deepEqual(busted.sort(), [2, 3]);
});


test('a throwing onSeatBusted hook still clears the busted seat', () => {
  const p1 = player(1, 'Winner', 1000, 0, []);
  const p2 = player(2, 'Busted', 0, 0, []);
  const p3 = player(3, 'Busted too', 0, 0, []);
  const t = tableWith([p1, p2, p3], { seats: 3, game: 'spingold' });
  t.street = 'ended';
  t.nextHandAt = 1;
  t.hooks = { onSeatBusted: () => { throw new Error('hook failed'); }, onHandComplete: () => {} };
  t.tick(2);
  assert.equal(t.seats[1].player, null);
  assert.equal(t.seats[2].player, null);
});


test('spin award reports the minted prize', () => {
  const p1 = player(1, 'Winner', 1000, 0, []);
  const p2 = player(2, 'Busted', 0, 0, []);
  const t = tableWith([p1, p2], { seats: 2, game: 'spingold', min_buyin: 5000, max_buyin: 5000 });
  t.spinTicket = () => 99_999_999; // the 2x row
  t.drawSpin();
  t.street = 'ended';
  t.nextHandAt = 1;
  let minted = 0;
  t.hooks = { onMint: (_table, kind, amount) => { if (kind === 'spin') minted += amount; }, onHandComplete: () => {} };
  t.tick(2);
  assert.equal(minted, 10000);
});


test('snapshots and events carry a table epoch and monotonic version', () => {
  const p1 = player(1, 'A', 1000, 0, []);
  const t = tableWith([p1], { seats: 1 });
  const before = t.snapshotFor();
  t.emit({ type: 'test' });
  const after = t.snapshotFor();
  assert.equal(before.tableEpoch, after.tableEpoch);
  assert.equal(after.tableVersion, before.tableVersion + 1);
});


test('PLO5 and PLO6 deal five and six hole cards', () => {
  const p1 = player(1, 'A', 1000, 0, []);
  const p2 = player(2, 'B', 1000, 0, []);
  const t5 = tableWith([p1, p2], { seats: 2, game: 'omaha5' });
  assert.equal(t5.omahaHole, 5);
  const t6 = tableWith([p1, p2], { seats: 2, game: 'omaha6' });
  assert.equal(t6.omahaHole, 6);
});


test('Quick Flip marks its first hand all-in', () => {
  const p1 = player(1, 'A', 10000, 0, []);
  const p2 = player(2, 'B', 10000, 0, []);
  const t = tableWith([p1, p2], { seats: 2, tournament: { prizePool: 100000, mode: 'FLIP' } });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  assert.equal(t.handNo, 1);
  assert.ok(t.street === 'ended' || t.street === 'showdown' || t.street === 'river');
});

test('Bounty and satellite tournament modes are wired', () => {
  const p1 = player(1, 'Winner', 5000, 100, ['Ah', 'Ad'].map(C));
  const p2 = player(2, 'Busted', 0, 100, ['Qh', 'Jd'].map(C));
  const p3 = player(3, 'Third', 0, 100, ['Th', '8d'].map(C));
  const t = tableWith([p1, p2, p3], { seats: 3, tournament: { prizePool: 10000, mode: 'BOUNTY', legacyBounties: true, bounty: 500 } });
  t.board = ['2s', '3d', '7h', '9c', 'Kd'].map(C);
  t.doShowdown();
  t.nextHandAt = 1;
  let paid = 0;
  t.hooks = { onBounty: (_t, info) => { paid += info.amount; }, onTournamentPayout: () => {}, onTournamentEnd: () => {} };
  t.tick(2);
  assert.equal(paid, 1000);

  const sat = tableWith([player(1, 'Seat', 100, 0, [])], { seats: 1, tournament: { prizePool: 0, mode: 'SATELLITE', ticket: 'Sunday Major' } });
  let ticket = null;
  sat.hooks = { onTournamentEnd: (table, w) => { ticket = w.ticket; } };
  sat.awardTournamentWinner();
  assert.equal(ticket, 'Sunday Major');
  assert.equal(sat.tournament.winner.prize, 0);
});


test('All-in or Fold asks each player and only accepts all-in or fold', () => {
  const p1 = player(1, 'A', 1000, 0, []);
  const p2 = player(2, 'B', 1000, 0, []);
  const t = tableWith([p1, p2], { seats: 2, game: 'aof' });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  assert.ok(t.actor);
  const first = t.actor;
  assert.equal(t.act(first, 'check').ok, false);
  assert.equal(t.act(first, 'allin').ok, true);
  const second = t.actor;
  if (second) t.act(second, 'fold');
  assert.ok(['showdown', 'ended', 'river'].includes(t.street));
});


test('All-in or Fold: a stack shorter than the big blind can still go all-in (EGM round 2)', () => {
  const p1 = player(1, 'A', 80, 0, []);
  const p2 = player(2, 'B', 80, 0, []);
  const t = tableWith([p1, p2], { seats: 2, game: 'aof' });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  const first = t.actor;
  assert.ok(first, 'the small blind is asked');
  const res = t.act(first, 'allin');
  assert.equal(res.ok, true, res.error);
  assert.equal(t.act(first, 'call').ok, false, 'not the actor any more');
  assert.ok(['showdown', 'ended'].includes(t.street), 'both all-in: the board runs out');
});

test('All-in or Fold: a plain call is still refused before anyone shoves', () => {
  const t = tableWith([player(1, 'A', 1000, 0, []), player(2, 'B', 1000, 0, [])], { seats: 2, game: 'aof' });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  assert.equal(t.act(t.actor, 'call').ok, false);
});

test('an auto-straddle posts a third blind and opens action after it', () => {
  const p1 = player(1, 'A', 10000, 0, []);
  const p2 = player(2, 'B', 10000, 0, []);
  const p3 = player(3, 'C', 10000, 0, []);
  // Native PostStraddle auto-action flag: the straddle posts without a prompt.
  for (const p of [p1, p2, p3]) p.autoStraddle = true;
  const t = tableWith([p1, p2, p3], { seats: 3, straddle: true });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  const straddler = [p1, p2, p3].find((p) => p.lastAction?.action === 'Straddle');
  assert.ok(straddler);
  assert.equal(straddler.totalBet, 200);
  assert.ok(t.actor);
});


test('run it twice deals two boards and splits the pot', () => {
  const p1 = player(1, 'A', 1000, 500, ['As', 'Ks'].map(C));
  const p2 = player(2, 'B', 1000, 500, ['2d', '7c'].map(C));
  const t = tableWith([p1, p2], { seats: 2 });
  t.pot = 1000;
  t.deck = makeDeck(false);
  t.runoutMulti(2);
  assert.equal(t.result.boards.length, 2);
  assert.equal(t.result.boards[0].length, 5);
  assert.equal(t.result.boards[1].length, 5);
  const paid = t.result.winners.reduce((a, w) => a + w.amount, 0);
  assert.equal(paid, 950);
});


test('Spin insurance is disabled until native settlement is observed', () => {
  const p1 = player(1, 'A', 5000, 0, []);
  const p2 = player(2, 'B', 5000, 0, []);
  const t = tableWith([p1, p2], { seats: 2, game: 'spingold', min_buyin: 5000 });
  t.street = 'idle';
  const res = t.setInsurance(1, true);
  assert.equal(res.ok, false);
  assert.match(res.error, /not available/i);
  assert.equal(p1.stack, 5000);
  assert.ok(!p1.insurance);
});

test('a Rush fold queues a cross-table move', () => {
  const p1 = player(1, 'A', 10000, 0, []);
  const p2 = player(2, 'B', 10000, 0, []);
  const t = tableWith([p1, p2], { seats: 2, game: 'rush' });
  t.street = 'idle';
  t.handNo = 0;
  t.startHand();
  const actor = t.actor;
  t.act(actor, 'fold');
  const folded = [p1, p2].find((p) => p.folded);
  assert.equal(folded.rushQueued, true);
});


test('run it twice handles a multiway side pot and conserves chips', () => {
  const p1 = player(1, 'Short', 1000, 100, ['As', 'Ks'].map(C));
  const p2 = player(2, 'Big A', 1000, 300, ['Qd', 'Qc'].map(C));
  const p3 = player(3, 'Big B', 1000, 300, ['7h', '8h'].map(C));
  const t = tableWith([p1, p2, p3], { seats: 3 });
  t.pot = 700;
  t.deck = makeDeck(false);
  t.runoutMulti(2);
  assert.equal(t.result.boards.length, 2);
  const paid = t.result.winners.reduce((a, w) => a + w.amount, 0);
  assert.equal(paid, 665);
});

test('time bank cards add fixed seconds and are limited per action', () => {
  const t = tableWith([player(1, 'A', 1000, 0, []), player(2, 'B', 1000, 0, [])]);
  t.street = 'river';
  t.actor = 1;
  t.actionEndsAt = Date.now();
  t.seats[0].player.timeBankCards = 3;
  const first = t.useTimeBank(1, 999);
  assert.equal(first.ok, true);
  assert.equal(first.seconds, 15, 'a card is worth fixed seconds whatever the client asks');
  assert.equal(first.cards, 2);
  assert.ok(first.endsAt >= Date.now() + 14000);
  assert.equal(t.useTimeBank(1).ok, true);
  assert.equal(t.useTimeBank(1).ok, false, 'two cards per action');
  const empty = tableWith([player(3, 'C', 1000, 0, []), player(4, 'D', 1000, 0, [])]);
  empty.actor = 3;
  empty.actionEndsAt = Date.now();
  empty.seats[0].player.timeBankCards = 0;
  assert.equal(empty.useTimeBank(3).ok, false);
});

test('tournament blinds advance on the clock, not hand count', () => {
  const t = new PokerTable({
    id: 'clock', name: 'Clock', game: 'holdem', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 10000,
    tournament: { blindEvery: 0.001, level: 1, prizePool: 10000 },
  });
  t.street = 'ended';
  t.nextHandAt = 0;
  const sb = t.sb;
  t.tick(Date.now() + 100);
  assert.equal(t.tournament.level, 2);
  assert.ok(t.sb > sb);
});

test('a clock change preserves the active street raise and applies new blinds between hands', () => {
  const t = new PokerTable({ id:'in-hand', game:'holdem', seats:2, sb:50, bb:100,
    tournament:{ blindEvery:1, level:1, prizePool:10000 } });
  t.street = 'flop';
  t.minRaise = 400;
  const at = t.tournament.levelStartedAt + 60000;
  t.tick(at);
  assert.equal(t.tournament.level, 2);
  assert.deepEqual([t.sb,t.bb,t.minRaise], [50,100,400]);
  t.street = 'ended';
  t.nextHandAt = 0;
  t.tick(at);
  assert.deepEqual([t.sb,t.bb,t.minRaise], [75,150,150]);
});

test('flights of one tournament share the blind level and clock', () => {
  const shared = { blindEvery: 0.001, level: 1, prizePool: 10000 };
  const cfg = { game: 'holdem', sb: 50, bb: 100, seats: 2, min_buyin: 1000, max_buyin: 10000, tournament: shared };
  const a = new PokerTable({ id: 'flight-a', name: 'A', ...cfg });
  const b = new PokerTable({ id: 'flight-b', name: 'B', ...cfg });
  a.street = 'ended';
  b.street = 'ended';
  const at = Date.now() + 100;
  a.tick(at); // the first flight to tick advances the shared clock
  assert.equal(shared.level, 2);
  assert.equal(a.sb, 75);
  b.tick(at); // a flight that ticked later catches up without double-advancing
  assert.equal(shared.level, 2);
  assert.equal(b.sb, a.sb);
  assert.equal(b.bb, a.bb);
  // A flight opened after the level moved starts on the current blinds.
  const late = new PokerTable({ id: 'flight-c', name: 'C', ...cfg });
  assert.equal(late.sb, a.sb);
  assert.equal(late.bb, a.bb);
});

test('sit out next hand keeps the current hand and applies at the next deal', () => {
  const t = new PokerTable({
    id: 'sitout', name: 'Sit out', game: 'holdem', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 5000,
  });
  const a = player(1, 'A', 1000, 100, [C('As'), C('Kh')]);
  const b = player(2, 'B', 1000, 100, [C('Qd'), C('Jc')]);
  t.seats[0].player = a;
  t.seats[1].player = b;
  t.street = 'preflop';
  t.handNo = 1;

  assert.equal(t.requestSitOut(1, true).ok, true);
  assert.equal(a.sitOutNextHand, true);
  assert.equal(a.sittingOut, false, 'the current hand is not cut short');

  // The next deal consumes the flag and does not put the player in blinds.
  t.street = 'ended';
  t.nextHandAt = 0;
  t.startHand();
  assert.equal(a.sittingOut, true);
  assert.equal(a.sitOutNextHand, false);

  // Cancelling sits back in.
  t.requestSitOut(1, false);
  assert.equal(a.sittingOut, false);
  assert.equal(a.sitOutNextHand, false);
});

test('sitting out between hands takes effect immediately', () => {
  const t = new PokerTable({
    id: 'sitout2', name: 'Sit out', game: 'holdem', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 5000,
  });
  t.seats[0].player = player(1, 'A', 1000, 0, []);
  t.seats[1].player = player(2, 'B', 1000, 0, []);
  t.street = 'ended';
  t.requestSitOut(1, true);
  assert.equal(t.seats[0].player.sittingOut, true);
  assert.ok(!t.seats[0].player.sitOutNextHand, 'not deferred when no hand is running');
});

test('called-bet winners show and losers muck unless auto-muck is off', () => {
  const winner = player(1, 'Winner', 1000, 100, [C('As'), C('Ah')]);
  const mucker = player(2, 'Mucker', 1000, 100, [C('Kd'), C('Qc')]);
  mucker.autoMuck = true;
  const t = tableWith([winner, mucker]);
  t.lastAggressor = winner.id;
  t.board = ['2c', '7d', '9s', 'Jh', '3c'].map(C);
  t.pot = 200;
  t.doShowdown();
  assert.equal(winner.reveal, true, 'the winner shows');
  assert.equal(mucker.reveal, false, 'a loser mucks by default');
  assert.equal(t.snapshotFor(9).players.find((p) => p.id === 2).cards.every((c) => c === '??'), true);

  const winner2 = player(1, 'Winner', 1000, 100, [C('As'), C('Ah')]);
  const shower = player(2, 'Shower', 1000, 100, [C('Kd'), C('Qc')]);
  shower.autoMuck = false;
  const t2 = tableWith([winner2, shower]);
  t2.lastAggressor = winner2.id;
  t2.board = ['2c', '7d', '9s', 'Jh', '3c'].map(C);
  t2.pot = 200;
  t2.doShowdown();
  assert.equal(shower.reveal, true, 'auto-muck off shows the losing hand');
});

test('the last aggressor shows first and cannot muck a called bet', () => {
  const winner = player(1, 'Winner', 1000, 100, [C('As'), C('Ah')]);
  const bettor = player(2, 'Bettor', 1000, 100, [C('Kd'), C('Qc')]);
  bettor.autoMuck = true;
  const t = tableWith([winner, bettor]);
  t.board = ['2c', '7d', '9s', 'Jh', '3c'].map(C);
  t.pot = 200;
  t.lastAggressor = 2;
  t.doShowdown();
  assert.equal(bettor.reveal, true, 'the called aggressor tables the hand even with auto-muck on');
  assert.equal(t.result.showFirst, 1, 'the aggressor seat turns first');

  const a = player(1, 'A', 1000, 100, [C('As'), C('Ah')]);
  const b = player(2, 'B', 1000, 100, [C('Kd'), C('Qc')]);
  const t2 = tableWith([a, b]);
  t2.board = ['2c', '7d', '9s', 'Jh', '3c'].map(C);
  t2.pot = 200;
  t2.button = 0;
  t2.doShowdown();
  assert.equal(t2.result.showFirst, 1, 'checked down: the first live seat left of the button shows first');
});

test('checked down, the first seat to show tables its hand even with auto-muck on (EGM LOW)', () => {
  const loser = player(1, 'Loser', 1000, 100, [C('Kd'), C('Qc')]);
  const winner = player(2, 'Winner', 1000, 100, [C('As'), C('Ah')]);
  loser.autoMuck = true;
  const t = tableWith([loser, winner]);
  t.board = ['2c', '7d', '9s', 'Jh', '3c'].map(C);
  t.pot = 200;
  t.button = 1;
  t.doShowdown();
  assert.equal(t.result.showFirst, 0, 'the loser sits first left of the button');
  assert.equal(loser.reveal, true, 'the first to show cannot muck before anyone has shown');
  assert.ok(t.result.hands.find((h) => h.seat === 0).cards, 'its cards are in the public result');
});

test('a player can show one card or both after the hand ends', () => {
  const t = new PokerTable({
    id: 'show', name: 'Show', game: 'holdem', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 5000,
  });
  const hero = player(1, 'Hero', 900, 100, [C('As'), C('Kh')]);
  const other = player(2, 'Other', 900, 100, [C('Qd'), C('Jc')]);
  t.seats[0].player = hero;
  t.seats[1].player = other;
  t.street = 'preflop';
  const events = [];
  t.on((e) => events.push(e));

  assert.equal(t.showCards(1, [0]).ok, false, 'cards can only be shown after the hand');
  t.street = 'ended';
  assert.equal(t.showCards(1, [9]).ok, false, 'only dealt cards can be picked');
  // Native ShowMuck / Codex rooms.mjs: a player dealt into the hand may show after folding.
  other.folded = true;
  assert.equal(t.showCards(2, [0]).ok, true, 'a folded player may show');
  const foldedSeat = t.snapshotFor(1).players.find((p) => p.id === 2);
  assert.deepEqual(foldedSeat.cards, ['Qd', '??'], 'the folded seat keeps the shown card face up (EGM round 3)');
  other.folded = false;
  other.shown = [];

  assert.equal(t.showCards(1, [0]).ok, true);
  const half = t.snapshotFor(2).players.find((p) => p.id === 1);
  assert.deepEqual(half.shown, [0]);
  assert.equal(half.cards[0], 'As');
  assert.equal(half.cards[1], '??', 'the other card stays hidden');
  const own = t.snapshotFor(1).players.find((p) => p.id === 1);
  assert.deepEqual(own.cards, ['As', 'Kh'], 'the owner always sees both');

  // Showing more later adds to what is shown; a shown card never goes back face down.
  assert.equal(t.showCards(1, [0]).ok, true, 'the same selection again is idempotent');
  assert.equal(events.filter((e) => e.type === 'cards_shown' && e.playerId === 1).length, 1, 'no repeat announcement');
  assert.deepEqual(t.showCards(1, [1]).shown, [0, 1], 'the second card joins the first');
  assert.deepEqual(t.snapshotFor(2).players.find((p) => p.id === 1).cards, ['As', 'Kh']);
  const shows = events.filter((e) => e.type === 'cards_shown' && e.playerId === 1);
  assert.deepEqual(shows.map((e) => e.cards), [['As'], ['Kh']], 'each announcement names only the new cards');
});

test('a busted cash player gets a reload window before the next deal', () => {
  const t = new PokerTable({
    id: 'reload', name: 'Reload', game: 'holdem', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 5000,
  });
  const busted = player(1, 'Busted', 0, 0, []);
  const other = player(2, 'Other', 1000, 0, []);
  t.seats[0].player = busted;
  t.seats[1].player = other;
  t.street = 'ended';
  t.nextHandAt = Date.now() - 1;
  const events = [];
  t.on((e) => events.push(e));

  const now = Date.now();
  assert.equal(t.openRebuyWindow(now), true);
  assert.equal(t.nextHandAt, now + 30000, 'the player gets the full 30-second reload window');
  assert.equal(busted.sittingOut, false, 'a bust does not immediately sit the player out');
  const offer = events.find((e) => e.type === 'rebuy_offer');
  assert.equal(offer.playerId, 1);
  assert.equal(offer.min, 1000, 'a reload brings the stack back to the minimum');

  // Ticking inside the window must not deal the next hand.
  t.tick(now + 29999);
  assert.equal(busted.sittingOut, false);
  assert.equal(t.seats[0].player, busted, 'the seat stays reserved during the window');
  assert.equal(events.filter(e => e.type === 'rebuy_offer').length, 1);
  assert.equal(t.street, 'ended');
  assert.equal(t.handNo, 0);

  // Reloading clears the prompt and pulls the next deal in.
  busted.stack = 1000;
  t.clearRebuyHold(1);
  assert.ok(t.nextHandAt <= Date.now() + 1600);
  assert.equal(t.openRebuyWindow(now + 200), false, 'a prompted bust is not offered twice');
});

test('tournaments and Jackpot SNG never open a reload window', () => {
  for (const extra of [{ tournament: { prizePool: 1000, level: 1, blindEvery: 10 } }, { game: 'spingold' }]) {
    const t = new PokerTable({
      id: 'noreload', name: 'No reload', game: 'holdem', sb: 50, bb: 100, seats: 2,
      min_buyin: 1000, max_buyin: 5000, ...extra,
    });
    t.seats[0].player = player(1, 'Busted', 0, 0, []);
    t.seats[1].player = player(2, 'Other', 1000, 0, []);
    t.street = 'ended';
    t.nextHandAt = Date.now() - 1;
    assert.equal(t.openRebuyWindow(), false);
  }
});

test('table snapshot exposes the active hand id for evidence reporting', () => {
  const t = tableWith([player(1, 'A', 1000, 0, []), player(2, 'B', 1000, 0, [])]);
  t.handId = 'hand-evidence-42';
  assert.equal(t.snapshotFor().handId, 'hand-evidence-42');
});

test('a wait-list seat hold keeps bots and other players out of that seat', () => {
  const t = new PokerTable({ id: 'held', name: 'Held', game: 'holdem', sb: 50, bb: 100, seats: 3, min_buyin: 100, max_buyin: 100000 });
  t.setHolds([[0, 42]]);
  assert.equal(t.fillBots(3), 2, 'bots fill only the unheld seats');
  assert.equal(t.seats[0].player, null);
  assert.equal(t.freeSeatFor(7), null, 'nobody else sees the held seat as free');
  assert.deepEqual(t.sit({ id: 7, nick: 'Other' }, 0), { ok: false, error: 'seat held' });
  assert.equal(t.freeSeatFor(42).index, 0);
  assert.equal(t.sit({ id: 42, nick: 'Holder' }, null, 1000).seat, 0, 'the holder takes it');
});

test('omaha: show one card, then the rest', () => {
  const t = new PokerTable({
    id: 'show-plo', name: 'Show PLO', game: 'omaha', sb: 50, bb: 100, seats: 2,
    min_buyin: 1000, max_buyin: 5000,
  });
  const hero = player(1, 'Hero', 900, 100, [C('As'), C('Kh'), C('Qd'), C('Jc')]);
  t.seats[0].player = hero;
  t.seats[1].player = player(2, 'Other', 900, 100, [C('2d'), C('3c'), C('4h'), C('5s')]);
  t.street = 'ended';
  assert.deepEqual(t.showCards(1, [2]).shown, [2]);
  assert.deepEqual(t.snapshotFor(2).players.find((p) => p.id === 1).cards, ['??', '??', 'Qd', '??']);
  assert.deepEqual(t.showCards(1, [0, 1, 2, 3]).shown, [0, 1, 2, 3]);
  assert.deepEqual(t.snapshotFor(2).players.find((p) => p.id === 1).cards, ['As', 'Kh', 'Qd', 'Jc']);
});

test('when the clock runs out facing a bet, a Time Bank card is spent before folding', () => {
  const t = tableWith([player(1, 'A', 1000, 0, [C('As'), C('Kd')]), player(2, 'B', 800, 200, [C('2c'), C('3d')])]);
  t.street = 'river';
  t.currentBet = 200;
  t.actor = 1;
  t.seats[0].player.timeBankCards = 2;
  t.actionEndsAt = Date.now() - 1;
  t.tick();
  assert.equal(t.actor, 1, 'still their turn');
  assert.equal(t.seats[0].player.folded, false);
  assert.equal(t.seats[0].player.timeBankCards, 1);
  assert.ok(t.actionEndsAt > Date.now());
});

test('a timeout still spends one card first, then folds and sits out (EGM round 3)', () => {
  const t = tableWith([player(1, 'A', 1000, 0, [C('As'), C('Kd')]), player(2, 'B', 800, 200, [C('2c'), C('3d')])]);
  t.street = 'river';
  t.currentBet = 200;
  t.actor = 1;
  t.seats[0].player.timeBankCards = 2;
  t.actionEndsAt = Date.now() - 1;
  t.tick();
  assert.equal(t.seats[0].player.folded, false, 'the time bank runs first');
  assert.equal(t.seats[0].player.timeBankCards, 1);
  t.actionEndsAt = Date.now() - 1;
  t.tick();
  assert.equal(t.seats[0].player.folded, true, 'one card per turn, then the fold');
  assert.equal(t.seats[0].player.sittingOut, true, 'the timeout sits the player out');
  assert.equal(t.seats[0].player.timeBankCards, 1);
});


test('Mystery draws whole-chip tiers including a one-chip minimum', () => {
  for (const [base, amounts] of [[50, [5, 13, 25, 50, 100, 250, 500]], [1, [1, 1, 1, 1, 2, 5, 10]]]) {
    amounts.forEach((amount, index) => {
      const table = tableWith([player(1, 'Winner', 5000, 100, ['Ah', 'Ad'].map(C)), player(2, 'Busted', 0, 100, ['Qh', 'Jd'].map(C))],
        { seats: 2, tournament: { prizePool: 10000, mode: 'MYSTERY', legacyBounties: true, bounty: base } });
      table.board = ['2s', '3d', '7h', '9c', 'Kd'].map(C);
      table.doShowdown(); table.nextHandAt = 1;
      const paid = [];
      table.hooks = { onBounty: (_table, info) => paid.push(info.amount), onTournamentPayout: () => {}, onTournamentEnd: () => {} };
      table.mysteryTier = count => { assert.equal(count, amounts.length); return index; };
      table.tick(2);
      assert.deepEqual(paid, [amount]);
    });
  }
});

test('an unpaid single-table finish reaches the placement ledger hook', () => {
  const players = [1, 2, 3, 4].map(id => player(id, String(id), id === 4 ? 0 : 1000, 0, []));
  const table = tableWith(players, { seats: 4, tournament: { prizePool: 3000 } });
  table.street = 'ended';
  table.nextHandAt = 1;
  const results = [];
  table.hooks = { onTournamentPayout: (_table, result) => results.push(result) };
  table.tick(2);
  assert.deepEqual(results.map(p => [p.id, p.place, p.payout]), [[4, 4, 0]]);
});
