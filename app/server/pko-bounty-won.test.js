// What a player won in bounties in one run of a progressive knockout event: the finish message
// splits it from the regular prize, as GG's does.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bountyWonInRun, fixedKnockoutReference, isFixedGgKnockout, reportsFinishBounty } from './pko-bounty-won.js';

const db = new DatabaseSync(':memory:');
db.exec(`CREATE TABLE transactions (id INTEGER PRIMARY KEY, user_id INTEGER, kind TEXT, currency TEXT,
  amount INTEGER, tournament_id TEXT, reference TEXT)`);
const add = (user, kind, amount, reference, tournament = 't1') =>
  db.prepare('INSERT INTO transactions (user_id,kind,currency,amount,tournament_id,reference) VALUES (?,?,?,?,?,?)').run(user, kind, 'PLAY', amount, tournament, reference);
const run = ':2026-12-04T12:00:00.000Z';
add(7, 'bounty', 250, 'pko:t1:9:1' + run);
add(7, 'bounty', 125, 'pko:t1:4:2' + run);
add(7, 'pko_winner_bounty', 1000, 'winner-head:t1' + run);
add(7, 'bounty', 999, 'pko:t1:9:1:2026-12-03T12:00:00.000Z'); // yesterday's run of the same event
add(7, 'bounty', 50, 'pko:t2:9:1' + run, 't2'); // another event
add(7, 'tourney_win', 5000, 'place:1' + run); // the regular prize
add(8, 'bounty', 75, 'pko:t1:7:1' + run);

test('sums the knockout shares and the winner\'s own bounty for this run only', () => {
  assert.equal(bountyWonInRun(db, { tournamentId: 't1', userId: 7, runKey: run }), 1375);
  assert.equal(bountyWonInRun(db, { tournamentId: 't1', userId: 8, runKey: run }), 75);
});

test('a player with no knockouts won nothing', () => {
  assert.equal(bountyWonInRun(db, { tournamentId: 't1', userId: 99, runKey: run }), 0);
});

test('a Mystery Bounty player won the envelopes they drew, and the champion any left undrawn', () => {
  add(11, 'mystery_bounty', 800, 'bounty:m1:tbl:12:5' + run, 'm1');
  add(11, 'mystery_bounty', 300, 'mystery-remainder:m1' + run, 'm1');
  add(11, 'mystery_bounty', 444, 'bounty:m1:tbl:3:5:2026-12-03T12:00:00.000Z', 'm1'); // yesterday's run
  assert.equal(bountyWonInRun(db, { tournamentId: 'm1', userId: 11, runKey: run }), 1100);
});

test('an event without runs (empty run key) sums all its bounty winnings', () => {
  add(12, 'bounty', 60, 'pko:t9:1:1', 't9');
  add(12, 'bounty', 40, 'pko:t9:2:1', 't9');
  assert.equal(bountyWonInRun(db, { tournamentId: 't9', userId: 12, runKey: '' }), 100);
});

test('finish messages report bounty winnings for GG PKO, GG Mystery and Mystery Battle only', () => {
  assert.equal(reportsFinishBounty({ payout_curve: 'gg', mode: 'BOUNTY' }, { progressiveBounty: true }), true);
  assert.equal(reportsFinishBounty({ payout_curve: 'gg', mode: 'MYSTERY' }, {}), true);
  assert.equal(reportsFinishBounty({ ruleset: 'play_mystery_battle', mode: 'MYSTERY' }, { mysteryBattle: true }), true);
  assert.equal(reportsFinishBounty({ payout_curve: 'gg', mode: 'NORMAL' }, {}), false);
  assert.equal(reportsFinishBounty({ mode: 'MYSTERY' }, {}), false);
  assert.equal(reportsFinishBounty(undefined, {}), false);
});

test('a Mystery Battle player won the final-table envelopes they shared', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE transactions(user_id INTEGER, kind TEXT, amount INTEGER, tournament_id TEXT, reference TEXT)');
  const add = db.prepare('INSERT INTO transactions VALUES (?,?,?,?,?)');
  add.run(1, 'mystery_bounty', 500, 'mbr-1', 'mbr:mbr-1:7');
  add.run(1, 'mystery_bounty', 125, 'mbr-1', 'mbr:mbr-1:9');
  add.run(2, 'mystery_bounty', 125, 'mbr-1', 'mbr:mbr-1:9');
  add.run(1, 'tourney_payout', 900, 'mbr-1', 'place');
  assert.equal(bountyWonInRun(db, { tournamentId: 'mbr-1', userId: 1, runKey: '' }), 625);
});

test('a fixed-bounty GG knockout is recognised and reports bounty winnings at the finish', () => {
  const knockout = { payout_curve: 'gg', mode: 'BOUNTY', bounty_variant: '', bounty: 400 };
  assert.equal(isFixedGgKnockout(knockout), true);
  assert.equal(reportsFinishBounty(knockout, {}), true);
  assert.equal(isFixedGgKnockout({ ...knockout, bounty_variant: 'pko' }), false, 'PKO is progressive');
  assert.equal(isFixedGgKnockout({ ...knockout, bounty_variant: 'itm_only' }), false);
  assert.equal(isFixedGgKnockout({ ...knockout, payout_curve: '' }), false, 'legacy bounty events keep their own settlement');
  assert.equal(isFixedGgKnockout({ ...knockout, bounty: 0 }), false);
  assert.equal(isFixedGgKnockout(null), false);
});

test('a fixed knockout is paid and looked up under one reference per bust', () => {
  const ref = fixedKnockoutReference({ tournamentId: 'ko-1', tableId: 'ko-1-t2', handNo: 17, bustedId: 9, runKey: ':2026-12-05T10:00:00.000Z' });
  assert.equal(ref, 'bounty:ko-1:ko-1-t2:17:9:2026-12-05T10:00:00.000Z');
  assert.notEqual(ref, fixedKnockoutReference({ tournamentId: 'ko-1', tableId: 'ko-1-t2', handNo: 40, bustedId: 9, runKey: ':2026-12-05T10:00:00.000Z' }),
    'a re-entry busted in a later hand is a separate knockout');
});
