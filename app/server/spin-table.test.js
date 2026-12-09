// P0 slices S1b/S1c: the live Jackpot SNG table draws from the verified table (server/spin.js),
// pays places 1-3 through the ledger exactly once and steps the verified blind schedule.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const serverDir = import.meta.dirname;
process.env.GGPOKER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'dangg-spin-table-'));
const { db, addTransactionEx, buyInsuredSpinSeat } = await import('./db.js');
const { PokerTable } = await import('./table.js');
const { settleSpinPayout, closeSpinSession, settleSpinInsurance } = await import('./spin-ledger.js');
const { isSpinStake, spinOutcome } = await import('./spin.js');

const STAKE = 10000;
const TICKET_100X = 5; // first ticket of the 100x row (60/30/10)
const TICKET_10X = 12005; // first ticket of the 10x row (80/20)
const TICKET_2X = 99_999_999; // last ticket, the 2x row (1-minute levels)
const MINUTE = 60_000;
let userSeq = 0;
let tableSeq = 0;

function makeUser() {
  userSeq += 1;
  const login = `spin_s1b_${userSeq}`;
  const info = db.prepare('INSERT INTO users (login, nick, password, balance) VALUES (?,?,?,?)')
    .run(login, `Spinner${userSeq}`, 'x', 100000);
  return Number(info.lastInsertRowid);
}

const balance = (id) => db.prepare('SELECT balance FROM users WHERE id = ?').get(id).balance;

// Seats three humans the way index.js seatHuman does: buy-in debit on a session, then sit.
function spinTable({ stake = STAKE, ticket = TICKET_100X, clock = null, paidOutcome = null, insured = false } = {}) {
  tableSeq += 1;
  const id = `spin-test-${tableSeq}`;
  const t = new PokerTable({
    id, name: `Spin Test ${tableSeq}`, game: 'spingold', category: 'Spin', sb: 10, bb: 20, ante: 0,
    min_buyin: stake, max_buyin: stake, seats: 3, speed: 'Fast',
  });
  if (paidOutcome) Object.assign(t.cfg, { chip_economy: 1, rakePercent: paidOutcome.rakePercent });
  const tickets = [];
  t.spinTicket = () => { tickets.push(ticket); return ticket; };
  if (clock) t.spinClock = () => clock.now;
  t.hooks = { onSpinInsurance: settleSpinInsurance, onSpinPayout: (table, p) => settleSpinPayout(table, p), onHandComplete: () => {} };
  if (paidOutcome) t.hooks.spinOutcome = () => paidOutcome;
  const users = [makeUser(), makeUser(), makeUser()];
  const start = users.map(balance);
  t.holdStart = true;
  users.forEach((uid, i) => {
    const sessionId = `${id}:s${i}`;
    if (insured && i === 0) buyInsuredSpinSeat(uid,stake,sessionId,id);
    else addTransactionEx(uid, 'buyin', -stake, 'Buy-in', 'USD', { sessionId, reference: `in:${sessionId}:1`, onDuplicate: 'skip' });
    t.sit({ id: uid, nick: `Spinner${uid}`, insurance:insured && i === 0, insurancePremium:stake }, i, stake, sessionId);
  });
  t.holdStart = false;
  t.maybeStart();
  return { t, users, start, tickets };
}

const playerOf = (t, uid) => t.seatOf(uid)?.player;

// End the running hand with the given stacks, then let the table settle eliminations.
function settleHand(t, stacks) {
  for (const [uid, stack] of stacks) {
    const p = playerOf(t, uid);
    if (p) Object.assign(p, { stack, inHand: false, folded: true });
  }
  t.street = 'ended';
  t.nextHandAt = 1;
  t.tick(2);
}

const paidTotal = (users, start) => users.reduce((sum, uid, i) => sum + balance(uid) - (start[i] - STAKE), 0);

test('a full spin draws once from the verified table and pays 1st/2nd/3rd exactly', () => {
  const { t, users, start, tickets } = spinTable();
  const expected = spinOutcome(STAKE, TICKET_100X);
  assert.equal(tickets.length, 1, 'one ticket per Spin');
  assert.equal(t.spinMultiplier, 100);
  assert.equal(t.spinPrize, 1_000_000);
  assert.deepEqual([...t.spinPayouts], expected.prizes);
  assert.deepEqual([...t.spinPayouts], [600000, 300000, 100000]);

  const [first, second, third] = users;
  settleHand(t, [[third, 0], [first, 20000], [second, 10000]]);
  assert.equal(balance(third), start[2] - STAKE + 100000, '3rd place paid on bust');
  settleHand(t, [[second, 0], [first, 30000]]);
  assert.equal(balance(second), start[1] - STAKE + 300000, '2nd place paid on bust');
  assert.equal(balance(first), start[0] - STAKE + 600000, 'winner paid 1st place');
  assert.deepEqual(t.spinWinner, { nick: `Spinner${first}`, id: first, prize: 600000 });
  assert.deepEqual(t.finished.map((f) => [f.id, f.place, f.payout]),
    [[third, 3, 100000], [second, 2, 300000], [first, 1, 600000]]);
  assert.equal(paidTotal(users, start), t.spinPrize, 'payouts sum to the prize pool');

  // No double pay: re-awarding, re-settling and the winner cashing out change nothing.
  t.awardSpinWinner();
  for (const f of t.finished) {
    assert.equal(settleSpinPayout(t, { ...f, sessionId: `${t.cfg.id}:s${users.indexOf(f.id)}`, isBot: false }).applied, false);
  }
  assert.equal(closeSpinSession(first, `${t.cfg.id}:s0`, 'Cash-out').applied, false);
  t.leaveSpin(first);
  assert.equal(t.finished.length, 3);
  assert.equal(paidTotal(users, start), t.spinPrize);
  const outs = db.prepare("SELECT COUNT(*) c FROM transactions WHERE session_id LIKE ? AND reference LIKE 'out:%'").get(`${t.cfg.id}:%`).c;
  assert.equal(outs, 3, 'one closing transaction per seat');
});

test('two players busting in one hand take 2nd and 3rd and the winner is crowned', () => {
  const { t, users, start } = spinTable({ ticket: TICKET_10X });
  assert.deepEqual([...t.spinPayouts], [80000, 20000, 0]);
  const [first, second, third] = users;
  settleHand(t, [[second, 0], [third, 0], [first, 30000]]);
  const places = Object.fromEntries(t.finished.map((f) => [f.id, f.place]));
  assert.deepEqual(places, { [second]: 2, [third]: 3, [first]: 1 });
  assert.equal(balance(first), start[0] - STAKE + 80000);
  assert.equal(balance(second), start[1] - STAKE + 20000);
  assert.equal(balance(third), start[2] - STAKE, '3rd is unpaid on an 80/20 row; session closed at 0');
  assert.equal(paidTotal(users, start), t.spinPrize);
  const close = db.prepare('SELECT kind, amount FROM transactions WHERE reference = ?').get(`out:${t.cfg.id}:s2`);
  assert.deepEqual({ ...close }, { kind: 'session_close', amount: 0 });
});

test('leaving a running spin takes the lowest open place, never a cash-out of chips', () => {
  const { t, users, start } = spinTable();
  const [first, second, third] = users;
  t.leaveSpin(third);
  closeSpinSession(third, `${t.cfg.id}:s2`, 'Cash-out');
  assert.equal(balance(third), start[2] - STAKE + 100000, 'leaver paid 3rd, chips not cashed out');
  settleHand(t, [[second, 0], [first, 30000]]);
  assert.equal(t.spinWinner.id, first);
  assert.equal(paidTotal(users, start), t.spinPrize);
});

test('snapshot exposes the drawn multiplier, prize and per-place payouts', () => {
  const { t } = spinTable();
  const spin = t.snapshotFor().spin;
  assert.equal(spin.multiplier, 100);
  assert.equal(spin.prize, 1_000_000);
  assert.equal(spin.buyIn, STAKE);
  assert.deepEqual([...spin.payouts], [600000, 300000, 100000]);
  assert.equal(spin.winner, null);
});

test('a finished spin with no humans left resets to a fresh, undrawn table', () => {
  const { t, users } = spinTable();
  settleHand(t, [[users[1], 0], [users[2], 0], [users[0], 30000]]);
  assert.ok(t.spinWinner);
  t.leaveSpin(users[0]);
  assert.equal(t.resetSpinIfIdle(), true);
  assert.equal(t.spinStarted(), false);
  assert.deepEqual([t.spinPayouts, t.spinWinner, t.finished.length, t.handNo], [null, null, 0, 0]);
});

test('an unobserved stake never deals or draws', () => {
  assert.equal(isSpinStake(5000), true);
  assert.equal(isSpinStake(10000, 10000), true);
  assert.equal(isSpinStake(15000), false);
  assert.equal(isSpinStake(5000, 10000), false, 'a variable buy-in is not a Spin stake');
  const { t, tickets } = spinTable({ stake: 15000 });
  assert.equal(t.spinStakeValid(), false);
  assert.equal(t.street, 'idle');
  assert.equal(t.handNo, 0);
  assert.equal(t.spinPayouts, null);
  assert.equal(tickets.length, 0);
});

test('a spin waits for all three seats before drawing', () => {
  const t = new PokerTable({ id: 'spin-two', name: 'Two', game: 'spingold', sb: 10, bb: 20, min_buyin: 5000, max_buyin: 5000, seats: 3 });
  t.sit({ id: 'a', nick: 'A', isBot: true }, 0, 5000);
  t.sit({ id: 'b', nick: 'B', isBot: true }, 1, 5000);
  assert.equal(t.handNo, 0);
  assert.equal(t.spinStarted(), false);
  t.sit({ id: 'c', nick: 'C', isBot: true }, 2, 5000);
  assert.equal(t.handNo, 1);
  assert.equal(t.spinStarted(), true);
});

// Boots db.js in a fresh process on `dataDir` and reports the Spin rows and a re-run of the migration.
function boot(dataDir, before = '') {
  const script = `
    const { db, ensureSpinTables } = await import('./db.js');
    ${before}
    const again = ensureSpinTables();
    const rows = db.prepare("SELECT id, sb, bb, min_buyin, max_buyin, seats, enabled FROM tables WHERE game = 'spingold' ORDER BY id").all();
    process.stdout.write(JSON.stringify({ rows, again }));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: serverDir, env: { ...process.env, GGPOKER_DATA: dataDir }, encoding: 'utf8',
  }));
}

test('Spin seed: observed 3-max 5,000/10,000 tables only, idempotent across boots', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dangg-spin-seed-'));
  try {
    const first = boot(dataDir);
    const enabled = first.rows.filter((r) => r.enabled);
    assert.equal(enabled.length, 8);
    assert.equal(first.rows.length, 8, 'a fresh database gets no 15,000 or 6-max rows');
    assert.deepEqual([...new Set(enabled.map((r) => r.min_buyin))].sort((a, b) => a - b), [5000, 10000]);
    for (const r of enabled) {
      assert.equal(r.max_buyin, r.min_buyin);
      assert.equal(r.seats, 3);
      assert.deepEqual([r.sb, r.bb], [10, 20]);
    }
    assert.deepEqual(first.again, { inserted: 0, disabled: 0 });
    const second = boot(dataDir);
    assert.deepEqual(second.rows, first.rows);
    assert.deepEqual(second.again, { inserted: 0, disabled: 0 });
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('Spin migration disables legacy 15,000 and 6-max rows and backfills missing ones', () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dangg-spin-seed-'));
  try {
    boot(dataDir);
    const legacy = `
      const ins = db.prepare("INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,sort) VALUES (?,?,'spingold','Spin',500,1000,0,?,?,?,'Fast',0,1)");
      ins.run('spingold-1', 'Jackpot SNG 1', 15000, 15000, 3);
      ins.run('spingold6-1', 'Jackpot SNG 6-Max 1', 30000, 30000, 6);
      db.prepare("DELETE FROM tables WHERE id = 'spingold-5000-2'").run();`;
    const migrated = boot(dataDir, legacy);
    // The boot itself ran the migration before the legacy rows existed, so the re-run does the work.
    assert.deepEqual(migrated.again, { inserted: 1, disabled: 2 });
    const byId = Object.fromEntries(migrated.rows.map((r) => [r.id, r]));
    assert.equal(byId['spingold-1'].enabled, 0);
    assert.equal(byId['spingold6-1'].enabled, 0);
    assert.equal(byId['spingold-5000-2'].enabled, 1);
    const third = boot(dataDir);
    assert.deepEqual(third.again, { inserted: 0, disabled: 0 }, 'a later boot finds nothing to do');
    assert.deepEqual(third.rows, migrated.rows);
  } finally {
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

// S1c: verified blind schedule. `clock.now` is the injected spin clock in ms.
const blindsOf = (t) => {
  const { blindLevel, smallBlind, bigBlind } = t.snapshotFor().spin;
  return [blindLevel, smallBlind, bigBlind];
};
const keepPlaying = (t, users) => settleHand(t, users.map((uid) => [uid, 10000]));

test('a 2x spin steps blinds by elapsed minutes, not hands', () => {
  const clock = { now: 5_000_000 };
  const { t, users } = spinTable({ ticket: TICKET_2X, clock });
  assert.equal(t.spinMultiplier, 2);
  assert.equal(t.spinStartedAt, 5_000_000);
  assert.deepEqual(blindsOf(t), [1, 10, 20]);
  for (let i = 0; i < 12; i += 1) keepPlaying(t, users);
  assert.deepEqual(blindsOf(t), [1, 10, 20], 'hands alone never raise a minute-based row');
  clock.now += MINUTE - 1;
  keepPlaying(t, users);
  assert.deepEqual(blindsOf(t), [1, 10, 20]);
  clock.now += 1;
  keepPlaying(t, users);
  assert.deepEqual(blindsOf(t), [2, 15, 30]);
  assert.deepEqual([t.sb, t.bb, t.minRaise], [15, 30, 30]);
  clock.now = 5_000_000 + 5 * MINUTE;
  keepPlaying(t, users);
  assert.deepEqual(blindsOf(t), [6, 50, 100]);
});

test('a 10x spin steps blinds every 10 completed hands, not minutes', () => {
  const clock = { now: 1_000 };
  const { t, users } = spinTable({ ticket: TICKET_10X, clock });
  assert.equal(t.spinMultiplier, 10);
  clock.now += 60 * MINUTE;
  for (let i = 0; i < 9; i += 1) keepPlaying(t, users);
  assert.equal(t.handNo, 10);
  assert.deepEqual(blindsOf(t), [1, 10, 20], 'time alone never raises a hand-based row');
  keepPlaying(t, users);
  assert.equal(t.spinCompletedHands, 10);
  assert.deepEqual(blindsOf(t), [2, 15, 30]);
  for (let i = 0; i < 10; i += 1) keepPlaying(t, users);
  assert.deepEqual(blindsOf(t), [3, 20, 40]);
});

test('the spin blind schedule caps at the last level', () => {
  const clock = { now: 0 };
  const timed = spinTable({ ticket: TICKET_2X, clock });
  clock.now = 10_000 * MINUTE;
  keepPlaying(timed.t, timed.users);
  assert.deepEqual(blindsOf(timed.t), [26, 1500, 3000]);

  const counted = spinTable({ ticket: TICKET_10X });
  counted.t.handNo = 5_000;
  keepPlaying(counted.t, counted.users);
  assert.deepEqual(blindsOf(counted.t), [26, 1500, 3000]);
});

test('a reset spin clears its blind clock and level', () => {
  const clock = { now: 0 };
  const { t, users } = spinTable({ ticket: TICKET_2X, clock });
  clock.now = 3 * MINUTE;
  settleHand(t, [[users[1], 0], [users[2], 0], [users[0], 30000]]);
  t.leaveSpin(users[0]);
  assert.equal(t.resetSpinIfIdle(), true);
  assert.deepEqual([t.spinStartedAt, t.spinLevel, t.sb, t.bb], [0, 0, 10, 20]);
  assert.deepEqual(blindsOf(t), [null, null, null]);
});

test('non-spin tables keep their configured blinds and expose no spin schedule', () => {
  tableSeq += 1;
  const t = new PokerTable({
    id: `holdem-s1c-${tableSeq}`, name: 'Holdem S1c', game: 'holdem', category: 'Cash', sb: 25, bb: 50, ante: 0,
    min_buyin: 1000, max_buyin: 5000, seats: 6, speed: 'Fast',
  });
  t.spinClock = () => { throw new Error('non-spin tables never read the spin clock'); };
  t.hooks = { onHandComplete: () => {} };
  const users = [makeUser(), makeUser()];
  t.holdStart = true;
  users.forEach((uid, i) => t.sit({ id: uid, nick: `Cash${uid}` }, i, 5000, `cash-${tableSeq}:${i}`));
  t.holdStart = false;
  t.maybeStart();
  for (let i = 0; i < 20; i += 1) keepPlaying(t, users);
  assert.ok(t.handNo >= 20);
  assert.deepEqual([t.sb, t.bb], [25, 50]);
  assert.equal(t.snapshotFor().spin, null);
});

// Wallet settlement is covered by spin-manager and organizer-chip-spin tests.
test('paid Spin bypasses the prize wheel and preserves its committed terms in snapshots', () => {
  const plan = { payoutModel: 'pooled', multiplier: null, rakePercent: 4, rakeAmount: 1200, entryTotal: 30000, prizePool: 28800, prizes: [28800, 0, 0] };
  const clock = { now: 0 };
  const { t, tickets } = spinTable({ paidOutcome: plan, clock });
  assert.deepEqual(tickets, [], 'paid game never draws a random multiplier');
  assert.equal(t.spinPrize, 28800);
  assert.deepEqual(t.spinPayouts, [28800, 0, 0]);
  t.cfg.rakePercent = 5;
  const snapshot = t.snapshotFor().spin;
  assert.equal(snapshot.payoutModel, 'pooled');
  assert.equal(snapshot.rakePercent, 4, 'display committed terms, not mutable config');
  assert.equal(snapshot.rakeAmount, 1200);
  assert.equal(snapshot.multiplier, null);
  clock.now = 120000; t.applySpinBlinds();
  assert.equal(t.spinLevel, 2, 'pooled game uses two-minute blind progression');
});

test('simultaneous busts pay by starting stack, then clockwise after the button', () => {
  for (const equal of [false, true]) {
    const { t, users, start } = spinTable();
    const [short, runnerUp, winner] = users;
    t.button = 0;
    t.handStartStack = { [short]: equal ? 5000 : 2000, [runnerUp]: 5000, [winner]: equal ? 20000 : 23000 };
    settleHand(t, [[short,0], [runnerUp,0], [winner,30000]]);
    assert.equal(balance(runnerUp), start[1] - STAKE + 300000);
    assert.equal(balance(short), start[0] - STAKE + 100000);
    assert.equal(paidTotal(users, start), t.spinPrize);
  }
});

for (const stake of [5000,10000]) for (const ticket of [TICKET_2X,TICKET_10X]) {
  test('insured seat settles once at draw: stake '+stake+', ticket '+ticket,()=>{
    const {t,users,start}=spinTable({stake,ticket,insured:true});
    const is2x = ticket === TICKET_2X;
    const afterDraw = start[0] - (is2x ? 0 : 2 * stake);
    assert.equal(balance(users[0]),afterDraw,
      is2x ? '2x returns the insured buy-in plus premium immediately' : 'non-2x keeps both debits');
    assert.equal(balance(users[1]),start[1]-stake);
    assert.ok(t.spinStarted());
    settleSpinInsurance(t,t.spinOutcome);
    assert.equal(balance(users[0]),afterDraw, 'draw settlement is idempotent');
    const insuranceRows=db.prepare("SELECT amount,reference FROM transactions WHERE user_id=? AND kind='insurance_refund'").all(users[0]);
    assert.deepEqual(insuranceRows.map(r=>r.amount),is2x?[stake*2]:[]);
    assert.equal(new Set(insuranceRows.map(r=>r.reference)).size,insuranceRows.length);

    // Exercise the final hand too: the insurance refund does not replace the normal prize.
    const [insured, second, third] = users;
    settleHand(t, [[second, 0], [third, 0], [insured, 3 * stake]]);
    const firstPrize = t.spinPayouts[0];
    assert.equal(balance(insured), afterDraw + firstPrize);
    assert.equal(balance(second), start[1] - stake + t.spinPayouts[1]);
    assert.equal(balance(third), start[2] - stake + t.spinPayouts[2]);
    const rows=db.prepare("SELECT kind,amount FROM transactions WHERE user_id=? AND session_id=? ORDER BY id")
      .all(insured,`${t.cfg.id}:s0`);
    assert.deepEqual(rows.map(({kind,amount})=>({kind,amount})),[
      {kind:'buyin',amount:-stake},
      {kind:'insurance_premium',amount:-stake},
      ...(is2x?[{kind:'insurance_refund',amount:2*stake}]:[{kind:'insurance_settled',amount:0}]),
      {kind:'spin_payout',amount:firstPrize},
    ]);
  });
}
