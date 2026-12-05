// SPDX-License-Identifier: AGPL-3.0-only
// Audit driver for final-table ICM deals, G19 cancellation refunds, the time-limited
// survival event, multi-round shootouts and flipouts. Every scenario boots its own isolated
// real server (temp data dir, own port), registers funded test accounts over HTTP, plays
// over WebSockets and reconciles the Play Money ledger.
//
//   node research/tournament-audit/gg-deals-cancel-shootout.mjs <scenario> [event] [players] [key=value ...]
//
// Scenarios (run one at a time):
//   deal            [gg-masters-freezeout] [16]  restart=<ms after the accept to kill the server>
//                                                stall=<ms to leave the first vote unanswered>
//                                                acceptFirst=1 accepts the full-final-table proposal
//   cancel-before   [gg-bounty-hunters-pko] [5]
//   cancel-pre      [gg-bounty-hunters-pko] [12] midhand=1 cancels while two players are all-in
//   cancel-itm      [gg-masters-freezeout] [16]
//   survival        [gg-survival-bounty] [14]    gtd=<n> replaces the guarantee for the run
//   shootout        [gg-shootout-6max] [36]      policy=duel busts one player per hand; wait=<ms>
//   flipout         [gg-daily-flipout] [30]      online=none leaves every player offline
//
// Prints one JSON line. Exit code 0: every check passed. 1: at least one check failed.
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';
import { ggPayoutTable, ggBuyinSplit } from '../../app/server/gg-tournament-rules.js';

const [scenario, eventArg, playersArg, ...rest] = process.argv.slice(2);
const opts = Object.fromEntries(rest.map((kv) => kv.split('=')));
const FUNDS_CENTS = 100_000 * 100;
const PASSWORD = 'fixture-password-11';
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
const REFUND_KIND = 'tourney_cancel_refund';
const DEFAULTS = {
  deal: ['gg-masters-freezeout', 16], 'cancel-before': ['gg-bounty-hunters-pko', 5],
  'cancel-pre': ['gg-bounty-hunters-pko', 12], 'cancel-itm': ['gg-masters-freezeout', 16],
  survival: ['gg-survival-bounty', 14], shootout: ['gg-shootout-6max', 36], flipout: ['gg-daily-flipout', 30],
};
if (!DEFAULTS[scenario]) { console.error('usage: gg-deals-cancel-shootout.mjs <' + Object.keys(DEFAULTS).join('|') + '> [event] [players] [key=value]'); process.exit(2); }
const event = eventArg || DEFAULTS[scenario][0];
const fieldSize = Number(playersArg) || DEFAULTS[scenario][1];

// The isolated server shares this process's shifted clock (minute :05 at launch), so a short
// run never meets the synchronized :55 break.
const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const serverEnv = { GGPOKER_TOURNEY_SCHEDULER_MS: '1000', NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') };

const checks = [];
const notes = {};
const check = (name, ok, detail) => { checks.push({ name, ok: !!ok, ...(detail === undefined ? {} : { detail }) }); return !!ok; };
const until = async (fn, ms, step = 150) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) return null; await sleep(step); }
};
const sum = (list, pick = (x) => x) => list.reduce((s, x) => s + pick(x), 0);

/** Independent Malmuth-Harville equities, to compare with the server's proposal. */
function icmEquities(stacks, prizes) {
  const n = stacks.length, eq = new Array(n).fill(0);
  const walk = (used, remaining, prob, place) => {
    if (place >= prizes.length || place >= n || remaining <= 0) return;
    for (let i = 0; i < n; i += 1) {
      if (used & (1 << i) || stacks[i] <= 0) continue;
      const p = prob * stacks[i] / remaining;
      eq[i] += p * prizes[place];
      walk(used | (1 << i), remaining - stacks[i], p, place + 1);
    }
  };
  walk(0, sum(stacks), 1, 0);
  return eq;
}

const ctx = { srv: null, db: null, entrants: [], errors: [], hands: new Set(), policy: 'passive', target: 0, lastHandAt: 0, tableStates: new Map() };
const api = '/api/tournaments/' + event;
const row = () => ctx.db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
const alive = () => ctx.entrants.filter((e) => !e.out);
const txRows = () => ctx.db.prepare('SELECT id,user_id,kind,amount,currency FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
const sumKinds = (tx, kinds) => sum(tx.filter((x) => kinds.includes(x.kind)), (x) => x.amount);
const roomState = () => { const s = ctx.db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state; return s ? JSON.parse(s) : null; };

async function openField() {
  ctx.srv = await startServer({ env: serverEnv });
  ctx.db = new DatabaseSync(ctx.srv.dataDir + '/ggpoker.db');
  ctx.db.exec('PRAGMA busy_timeout = 5000');
  if (!row()) throw new Error('Unknown catalog event ' + event);
  for (let i = 0; i < fieldSize; i += 1) {
    const login = `dcs_${i}`;
    const r = await ctx.srv.post('/api/auth/register', { body: { login, nick: `Dcs${i}`, password: PASSWORD } });
    if (r.status !== 200) throw new Error('register account: ' + JSON.stringify(r.data));
    ctx.db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS_CENTS, r.data.user.id);
    const reg = await ctx.srv.post(api + '/register', { token: r.data.token });
    if (reg.status !== 200) throw new Error(`register entry ${i}: ${reg.status} ${JSON.stringify(reg.data)}`);
    ctx.entrants.push({ id: r.data.user.id, login, token: r.data.token, moves: [], out: false, stack: null, seat: null, acted: new Set() });
  }
}

/** Bring the start to `startAgoMs` in the past with `lateRegMin` minutes of late registration. */
function makeDue({ startAgoMs = 5000, lateRegMin = 0, extra = '' } = {}) {
  const startAt = Date.now() - startAgoMs;
  ctx.db.prepare(`UPDATE tournaments SET start_at=?, late_reg=? ${extra} WHERE id=?`).run(new Date(startAt).toISOString(), lateRegMin, event);
  return startAt;
}

function decide(e, st) {
  const me = st.players.find((p) => p.id === e.id);
  const passive = (Number(st.currentBet) || 0) > (Number(me?.bet) || 0) ? 'fold' : 'check';
  if (ctx.policy === 'allin') return 'allin';
  if (ctx.policy !== 'duel' || alive().length <= ctx.target) return passive;
  // One table duels at a time: its two lowest account ids move all-in, everyone else folds.
  const seatedAt = new Map();
  for (const x of alive()) if (x.assigned) seatedAt.set(x.assigned, (seatedAt.get(x.assigned) || 0) + 1);
  const duelTable = [...seatedAt].filter(([, n]) => n >= 2).map(([id]) => id).sort()[0];
  if (duelTable !== st.id) return passive;
  const pair = st.players.filter((p) => !p.empty && p.inHand).map((p) => p.id).sort((a, b) => a - b).slice(0, 2);
  return pair.includes(e.id) ? 'allin' : passive;
}

async function attach(e) {
  const sock = ctx.srv.socket(e.token);
  e.sock = sock; e.acted = new Set();
  await sock.opened;
  sock.ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.type === 'error') { ctx.errors.push(m.error); return; }
    if (m.type === 'table_move') {
      e.assigned = m.tableId; e.afterMove = null;
      e.moves.push({ to: m.tableId, reason: m.reason || '' });
      sock.send({ type: 'join_table', tableId: m.tableId });
      return;
    }
    const st = m.state;
    if (m.type !== 'state' || !st?.tournament || st.id !== e.assigned) return;
    ctx.tableStates.set(st.id, st);
    const handKey = st.id + ':' + st.handNo;
    if (st.handNo > 0 && !ctx.hands.has(handKey)) { ctx.hands.add(handKey); ctx.lastHandAt = Date.now(); }
    const me = st.players.find((p) => p.id === e.id);
    if (!me) e.out = true;
    else {
      e.stack = me.stack; e.seat = me.seat; e.bounty = me.bounty;
      if (me.stack === 0 && (!me.inHand || ['idle', 'ended'].includes(st.street))) e.out = true;
      if (me.stack > 0) { e.out = false; e.lastStack = me.stack; }
      if (e.moves.length && !e.afterMove) {
        e.afterMove = { table: st.id, stack: me.stack + (Number(me.totalBet) || Number(me.bet) || 0), level: st.tournament.level, seated: st.players.filter((p) => !p.empty).map((p) => p.id) };
      }
    }
    if (st.tournament.winner) ctx.winner = st.tournament.winner;
    const key = [st.id, st.handNo, st.turnNo].join(':');
    if (st.actor === e.id && !e.acted.has(key)) {
      e.acted.add(key);
      sock.send({ type: 'action', action: decide(e, st), tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
    }
  });
}

async function seatEveryone() {
  for (const e of ctx.entrants) {
    await attach(e);
    let play;
    for (let attempt = 0; attempt < 40; attempt += 1) {
      play = await ctx.srv.post(api + '/play', { token: e.token });
      if (play.status === 200) break;
      await sleep(500);
    }
    if (play.status !== 200) throw new Error(`play ${e.id}: ${play.status} ${JSON.stringify(play.data)}`);
    e.assigned = play.data.tableId; e.firstTable = e.assigned;
    e.sock.send({ type: 'join_table', tableId: e.assigned });
  }
}

// A socket the server already dropped (a restart) never emits a second close event.
const closeSockets = () => Promise.all(ctx.entrants.filter((e) => e.sock && e.sock.ws.readyState !== 3)
  .map((e) => Promise.race([e.sock.close().catch(() => {}), sleep(2000)])));
const deal = (e, action) => ctx.srv.post(api + '/deal', { token: e.token, body: { action } });
const dealState = async () => (await ctx.srv.get(api + '/deal', { token: ctx.entrants[0].token })).data?.deal || null;
const published = async () => { const d = (await ctx.srv.get(api)).data; return Number(d?.prizePool ?? d?.tournament?.prizePool); };
const handsMove = async (ms) => { const before = ctx.hands.size; return !!(await until(() => ctx.hands.size > before, ms)); };
const oneTable = () => new Set(alive().map((e) => e.assigned)).size === 1;

/** Featured final table: every finalist confirms their own seat so play starts without the pick clock. */
async function confirmFinalSeats() {
  for (let round = 0; round < 12; round += 1) {
    let active = false;
    for (const e of alive()) {
      const r = await ctx.srv.post(api + '/pick-seat', { token: e.token, body: { seat: e.seat ?? 0 } });
      if (r.status === 200 || /turn/i.test(r.data?.error || '')) active = true;
    }
    if (!active) return;
  }
}

async function duelTo(target, ms = 150_000) {
  ctx.target = target; ctx.policy = 'duel';
  const reached = await until(() => alive().length <= target, ms);
  ctx.policy = 'passive';
  await sleep(1200);
  return !!reached;
}

/** Everyone still in opts in; resolves with the open proposal (or null). */
async function proposeDeal() {
  const responses = [];
  for (const e of alive()) responses.push((await deal(e, 'request')));
  const state = await until(async () => { const d = await dealState(); return d?.phase === 'proposing' ? d : null; }, 20_000, 250);
  return { responses, state };
}

async function playOut(ms = 150_000) {
  ctx.policy = 'allin';
  return !!(await until(() => row().status === 'completed', ms, 250));
}

/** Ledger, balances and currency checks shared by every scenario. */
function reconcile({ expectPrizes = null } = {}) {
  const tx = txRows();
  const byKind = {};
  for (const x of tx) byKind[`${x.kind}/${x.currency}`] = (byKind[`${x.kind}/${x.currency}`] || 0) + x.amount;
  const offBalance = [];
  for (const e of ctx.entrants) {
    const moved = sum(ctx.db.prepare("SELECT amount FROM transactions WHERE user_id=? AND currency='PLAY'").all(e.id), (x) => x.amount);
    const balance = ctx.db.prepare('SELECT balance FROM users WHERE id=?').get(e.id).balance;
    if (balance - FUNDS_CENTS !== moved * 100) offBalance.push({ id: e.id, balanceDelta: (balance - FUNDS_CENTS) / 100, ledger: moved });
  }
  const prizes = sumKinds(tx, PRIZE_KINDS), bounties = sumKinds(tx, BOUNTY_KINDS), refunds = sumKinds(tx, [REFUND_KIND]);
  const buyins = -sumKinds(tx, ['tourney_buyin']);
  check('every balance equals its ledger', !offBalance.length, offBalance.slice(0, 4));
  check('no negative balance', !ctx.db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n);
  check('only Play Money moved', tx.filter((x) => x.amount !== 0).every((x) => ['PLAY', 'TICKET'].includes(x.currency)));
  if (expectPrizes != null) check('placement prizes equal the pool', prizes === expectPrizes, { prizes, pool: expectPrizes });
  const prizeRows = tx.filter((x) => PRIZE_KINDS.includes(x.kind) && x.amount > 0);
  const perUser = new Map();
  for (const x of prizeRows) perUser.set(x.user_id, (perUser.get(x.user_id) || 0) + 1);
  check('nobody holds two placement prizes', [...perUser.values()].every((n) => n === 1), [...perUser].filter(([, n]) => n > 1));
  Object.assign(notes, { byKind, prizes, bounties, refunds, buyins, paidOut: prizes + bounties + refunds });
  return { tx, prizes, bounties, refunds, buyins, prizeRows };
}

/* ------------------------------- deals (G20) -------------------------------- */
async function runDeal() {
  await openField();
  const t0 = row();
  const startAt = makeDue({ startAgoMs: 35_000, lateRegMin: 1 });
  const closesAt = startAt + 60_000;
  await seatEveryone();
  const finalSeats = Number(t0.final_table_seats) || 9;
  const pool = await published();
  const table = ggPayoutTable(fieldSize, pool);
  notes.pool = pool; notes.paidPlaces = table.length;

  // 1. Refused while late registration is open (and before the final table).
  const early = await deal(ctx.entrants[0], 'request');
  check('deal refused while late registration is open', early.status === 409 && Date.now() < closesAt, { status: early.status, error: early.data?.error, lateRegOpen: Date.now() < closesAt });
  await until(() => Date.now() > closesAt + 1500, 70_000);
  if (fieldSize > finalSeats) {
    const preFinal = await deal(ctx.entrants[0], 'request');
    check('deal refused before the final table', preFinal.status === 409, { status: preFinal.status, error: preFinal.data?.error, tables: new Set(alive().map((e) => e.assigned)).size });
  }

  // 2. Final table.
  await duelTo(finalSeats);
  const formed = await until(() => oneTable() && alive().length <= finalSeats, 30_000);
  check('final table formed', !!formed, { alive: alive().length });
  if (t0.featured_final_table) await confirmFinalSeats();
  check('final table deals hands', await handsMove(40_000));

  // 3. First proposal with the whole final table, then one decline.
  const paidBefore = sumKinds(txRows(), PRIZE_KINDS);
  const first = await proposeDeal();
  notes.firstProposal = first.state ? { players: first.state.needed, sum: sum(first.state.splits, (s) => s.amount), remainingPool: pool - paidBefore, splits: first.state.splits.map((s) => [s.stack, s.amount]) } : { responses: first.responses.map((r) => [r.status, r.data?.error || r.data?.deal?.phase]) };
  if (check('unanimous opt-in opens a proposal', !!first.state, notes.firstProposal.responses)) {
    check(`proposal for ${first.state.needed} finalists equals the unpaid pool`, notes.firstProposal.sum === pool - paidBefore, { sum: notes.firstProposal.sum, unpaidPool: pool - paidBefore });
    await sleep(1500);
    const frozen = ctx.hands.size;
    await sleep(4000);
    check('dealing is paused while the vote is open', ctx.hands.size === frozen, { handsStarted: ctx.hands.size - frozen });
    if (opts.stall) {
      // Nobody answers: an unanswered vote should not hold the event for ever.
      await sleep(Number(opts.stall));
      const still = await dealState();
      notes.unansweredVote = { waitedMs: Number(opts.stall) + 5500, phase: still?.phase, handsStarted: ctx.hands.size - frozen };
      check('an unanswered vote expires and play resumes', still?.phase !== 'proposing' || ctx.hands.size > frozen, notes.unansweredVote);
    }
    if (opts.acceptFirst) {
      // Everyone takes the first proposal as offered; the event must still pay exactly the pool.
      for (const e of alive()) await deal(e, 'accept');
      notes.firstAccepted = (await dealState())?.dealMade;
      check('event completes after the deal', await playOut(), { status: row().status });
      await sleep(500);
      reconcile({ expectPrizes: pool });
      return;
    }
    const rowsBefore = txRows().length;
    const decline = await deal(alive().at(-1), 'reject');
    const after = await dealState();
    check('one decline cancels the proposal', decline.status === 200 && decline.data?.declined && after?.phase === 'idle' && !after?.dealMade, { status: decline.status, phase: after?.phase });
    check('play resumes after the decline', await handsMove(15_000));
    check('the decline paid nothing', txRows().length === rowsBefore);
  }

  // 4. Second proposal after at least one prize was paid, accepted by everyone.
  const dealAt = Number(opts.dealAt) || Math.max(2, table.length - 1);
  await duelTo(dealAt);
  await sleep(1500);
  notes.aliveAtDeal = alive().length;
  if (alive().length < 2) { check('at least two players reach the deal', false, { alive: alive().length }); return; }
  const second = await proposeDeal();
  if (!check('second unanimous opt-in opens a proposal', !!second.state, second.responses.map((r) => [r.status, r.data?.error || r.data?.deal?.phase]))) return;
  // The proposal only opens once every bust of the last hand is ranked and paid.
  const paidSoFar = sumKinds(txRows(), PRIZE_KINDS);
  notes.paidBeforeDeal = paidSoFar;
  const splits = second.state.splits;
  const remaining = table.slice(0, splits.length).map((r) => r.amount);
  const mine = icmEquities(splits.map((s) => s.stack), remaining);
  notes.deal = { splits: splits.map((s, i) => ({ id: s.id, stack: s.stack, amount: s.amount, icm: Math.round(mine[i] * 100) / 100 })), remaining, provisionalEvent: !!(t0.reentry_max || t0.rebuy_max || t0.addon_chips) };
  check('proposal matches an independent ICM calculation', splits.every((s, i) => Math.abs(s.amount - mine[i]) <= 1));
  check('proposal equals the remaining prizes', sum(splits, (s) => s.amount) === sum(remaining), { split: sum(splits, (s) => s.amount), remaining: sum(remaining) });
  const deferred = notes.deal.provisionalEvent ? sum(table.slice(splits.length), (r) => r.amount) : paidSoFar;
  check('split plus prizes already paid equals the pool', sum(splits, (s) => s.amount) + deferred === pool, { split: sum(splits, (s) => s.amount), earlierPrizes: deferred, pool });
  await sleep(1500);
  const frozen = ctx.hands.size;
  const voters = alive();
  for (const e of voters.slice(0, -1)) await deal(e, 'accept');
  await sleep(2500);
  const partial = await dealState();
  check('dealing stays paused until the last accept', ctx.hands.size === frozen && partial?.phase === 'proposing', { handsStarted: ctx.hands.size - frozen, phase: partial?.phase });
  const last = await deal(voters.at(-1), 'accept');
  check('unanimous accept locks the deal', last.status === 200 && last.data?.accepted && last.data?.deal?.dealMade, { status: last.status, data: last.data?.error });
  notes.paidAtAccept = sumKinds(txRows(), PRIZE_KINDS) - paidSoFar;

  // 5. Optional crash and restart on the same data.
  if (opts.restart != null) {
    await sleep(Number(opts.restart) || 0);
    await closeSockets();
    await ctx.srv.stop();
    ctx.srv = await startServer({ dataDir: ctx.srv.dataDir, env: serverEnv });
    for (const e of new Set([ctx.entrants[0], ...voters])) {
      const me = await ctx.srv.get('/api/me', { token: e.token });
      if (me.status !== 200) e.token = await ctx.srv.login(e.login, PASSWORD);
    }
    const restored = roomState();
    notes.restart = { killAfterMs: Number(opts.restart) || 0, savedPhase: restored?.mttDeal?.phase || null, savedAwards: restored?.mttDeal?.completed?.awards?.map((a) => a.amount) || null };
    check('the accepted deal survives the restart', !!restored?.mttDeal?.completed, notes.restart);
    ctx.policy = 'allin';
    for (const e of voters) {
      await attach(e);
      const play = await ctx.srv.post(api + '/play', { token: e.token });
      if (play.status === 200) { e.assigned = play.data.tableId; e.sock.send({ type: 'join_table', tableId: e.assigned }); }
      else notes.restart.play = [play.status, play.data?.error];
    }
  }

  // 6. Play continues to a winner; the agreed amounts are what is paid, once.
  check('event completes after the deal', await playOut(), { status: row().status });
  await sleep(500);
  const { tx } = reconcile({ expectPrizes: pool });
  const got = (id) => sum(tx.filter((x) => x.user_id === id && PRIZE_KINDS.includes(x.kind)), (x) => x.amount);
  const wrong = splits.filter((s) => got(s.id) !== s.amount).map((s) => ({ id: s.id, agreed: s.amount, paid: got(s.id) }));
  check('every finalist is paid the agreed amount', !wrong.length, wrong);
}

/* --------------------------- cancellation (G19) ----------------------------- */
async function adminCancel() {
  ctx.admin = ctx.admin || await ctx.srv.login('admin', 'admin123');
  return ctx.srv.post(`/api/admin/tournaments/${event}/cancel`, { token: ctx.admin });
}

async function runCancelBefore() {
  await openField();
  const t0 = row();
  const cost = t0.buyin + t0.fee;
  const charged = ctx.entrants.map((e) => (FUNDS_CENTS - ctx.db.prepare('SELECT balance FROM users WHERE id=?').get(e.id).balance) / 100);
  notes.charged = charged;
  const res = await adminCancel();
  check('cancel accepted', res.status === 200, res.data?.error);
  const refunds = res.data?.refunds || [];
  check('every registrant refunded buy-in plus fee', refunds.length === fieldSize && refunds.every((r) => r.totalRefund === cost), { cost, refunds: refunds.map((r) => r.totalRefund) });
  check('every balance is back to its starting amount', ctx.entrants.every((e) => ctx.db.prepare('SELECT balance FROM users WHERE id=?').get(e.id).balance === FUNDS_CENTS));
  check('registrations are removed', ctx.db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(event).n === 0);
  notes.statusAfter = row().status;
  const again = await adminCancel();
  check('a second cancel refunds nothing', again.status === 409 || (again.data?.refunded || 0) === 0, { status: again.status, refunded: again.data?.refunded });
  reconcile();
  check('refunds equal what was collected', notes.refunds === notes.buyins, { refunds: notes.refunds, buyins: notes.buyins });
}

/** Stacks as the players last saw them, plus chips still in front of them in a live hand. */
const seenStacks = () => {
  const seen = new Map();
  for (const e of alive()) {
    const st = ctx.tableStates.get(e.assigned);
    const p = st?.players.find((x) => x.id === e.id);
    if (!p) continue;
    const liveHand = !['idle', 'ended'].includes(st.street) && !st.result;
    seen.set(p.id, { stack: p.stack, inPot: liveHand ? Number(p.totalBet) || Number(p.bet) || 0 : 0, allIn: liveHand && !!p.allIn, bounty: p.bounty, street: st.street });
  }
  return seen;
};

async function runCancelRunning(phase) {
  await openField();
  const t0 = row();
  const split = ggBuyinSplit(t0);
  makeDue({ startAgoMs: 5000, lateRegMin: 0 });
  await seatEveryone();
  const pool = await published();
  const table = ggPayoutTable(fieldSize, pool);
  const collected = fieldSize * split.prizeShare;
  const target = phase === 'itm' ? Math.max(2, table.length - 1) : Math.max(table.length + 2, fieldSize - 2);
  notes.pool = pool; notes.collected = collected; notes.paidPlaces = table.length; notes.cancelAtAlive = target;
  ctx.admin = await ctx.srv.login('admin', 'admin123');
  let res, before;
  if (opts.midhand) {
    // Cancel at the instant two players are all-in against each other.
    ctx.target = target; ctx.policy = 'duel';
    const live = await until(() => [...ctx.tableStates.values()].find((st) => !['idle', 'ended'].includes(st.street) && st.players.filter((p) => !p.empty && p.allIn && p.inHand && !p.folded).length >= 2), 60_000, 10);
    notes.midhand = live ? { street: live.street, pot: live.pot, allIn: live.players.filter((p) => !p.empty && p.allIn).map((p) => p.id) } : null;
    before = seenStacks();
    res = await adminCancel();
    ctx.policy = 'passive';
  } else {
    const finalSeats = Number(t0.final_table_seats) || 9;
    if (phase === 'itm' && fieldSize > finalSeats) {
      await duelTo(finalSeats);
      await until(() => oneTable(), 30_000);
      if (t0.featured_final_table) await confirmFinalSeats();
      notes.finalTableDeals = await handsMove(40_000);
    }
    await duelTo(target);
    if (opts.settle) await sleep(Number(opts.settle));
    before = seenStacks();
    res = await adminCancel();
  }
  const survivors = alive().length;
  check('cancel accepted', res.status === 200, res.data?.error);
  const refunds = res.data?.refunds || [];
  const txBefore = txRows();
  const paidPrizes = sumKinds(txBefore, PRIZE_KINDS), paidBounties = sumKinds(txBefore, BOUNTY_KINDS);
  const poolShares = sum(refunds, (r) => r.poolShare);
  notes.cancel = { survivorsSeen: survivors, refunded: refunds.length, paidPrizes, paidBounties, poolShares,
    bountyRows: txBefore.filter((x) => BOUNTY_KINDS.includes(x.kind)).map((x) => [x.user_id, x.kind, x.amount]),
    refunds: refunds.map((r) => ({ id: r.id, fee: r.feeRefund, bounty: r.bountyRefund, pool: r.poolShare, total: r.totalRefund, seen: before.get(r.id) })) };
  check('every refund returns the fee', refunds.every((r) => r.feeRefund === t0.fee));
  if (split.bountyShare) check('bounties returned plus bounties already paid equal the bounty pool', sum(refunds, (r) => r.bountyRefund) + paidBounties === fieldSize * split.bountyShare,
    { returned: sum(refunds, (r) => r.bountyRefund), alreadyPaid: paidBounties, bountyPool: fieldSize * split.bountyShare });
  const provisional = !!(t0.reentry_max || t0.rebuy_max || t0.addon_chips);
  if (phase === 'itm') {
    const next = table[refunds.length - 1]?.amount || 0;
    const busted = table.slice(refunds.length);
    const owed = sum(busted, (r) => r.amount);
    notes.cancel.nextPrize = next; notes.cancel.bustedPrizesOwed = owed; notes.cancel.provisional = provisional;
    check('each survivor gets at least the next prize', refunds.every((r) => r.poolShare >= next), { next, shares: refunds.map((r) => r.poolShare) });
    check('survivor shares plus busted prizes equal the pool', poolShares + owed === pool, { poolShares, bustedPrizes: owed, pool });
    check('busted in-the-money players hold their prize', paidPrizes === owed, { paidPrizes, owed });
  } else {
    check('pool shares equal the collected pool (guarantee not honoured)', poolShares === collected, { poolShares, collected });
    const equal = Math.floor(Math.floor(collected / 2) / Math.max(1, refunds.length));
    check('each survivor gets the equal half share', refunds.every((r) => r.poolShare >= equal), { equal });
    const chipHalf = collected - Math.floor(collected / 2);
    const total = sum([...before.values()], (p) => p.stack + p.inPot);
    const unfair = refunds.map((r) => { const p = before.get(r.id); return p ? { id: r.id, chipPart: r.poolShare - equal, byFullStack: Math.round(chipHalf * (p.stack + p.inPot) / total), allIn: p.allIn } : null; })
      .filter((x) => x && Math.abs(x.chipPart - x.byFullStack) > Math.max(25, x.byFullStack * 0.1));
    check('chip half follows each stack including chips in the pot', !unfair.length, unfair);
  }
  check('registrations are removed', ctx.db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(event).n === 0);
  notes.statusAfter = row().status;
  await sleep(1500);
  const { prizes, bounties, refunds: refunded, buyins } = reconcile();
  const allowed = phase === 'itm' ? pool + fieldSize * (split.bountyShare + t0.fee) : buyins;
  check('total paid out does not exceed what the rules allow', prizes + bounties + refunded <= allowed, { paidOut: prizes + bounties + refunded, allowed });
  check('nothing is paid after the cancel', txRows().length === txBefore.length);
}

/* --------------------------- time-limited survival -------------------------- */
async function runSurvival() {
  await openField();
  const t0 = row();
  const split = ggBuyinSplit(t0);
  const topN = Number(t0.survival_top_n) || 9;
  // gtd=<n> replaces the guarantee, so a run can put the collected pool above it.
  const gtd = opts.gtd == null ? Number(t0.gtd) || 0 : Math.max(0, Math.trunc(Number(opts.gtd)) || 0);
  const startAt = makeDue({ startAgoMs: 10_000, lateRegMin: 0, extra: `, time_limit_min=1, gtd=${gtd}` });
  const cutoffAt = startAt + 60_000;
  await seatEveryone();
  const pool = await published();
  await duelTo(fieldSize - 2, 25_000);
  const bustedEarly = fieldSize - alive().length;
  let before = null;
  // Keep the last room snapshot written before the cutoff.
  const after = await until(() => {
    const s = roomState();
    if (!s) return null;
    if ((s.finished || []).length > bustedEarly && Date.now() >= cutoffAt - 500) return s;
    before = s; return null;
  }, cutoffAt - Date.now() + 20_000, 100);
  if (!check('the cutoff eliminates players outside the top ' + topN, !!after, { finished: roomState()?.finished?.length, bustedEarly })) return;
  const stacksBefore = (before?.flights || []).flatMap((f) => f.players).map((p) => ({ id: p.id, stack: p.stack, bounty: p.bounty })).sort((a, b) => b.stack - a.stack);
  const cut = after.finished.slice(bustedEarly);
  const stillIn = after.flights.flatMap((f) => f.players).filter((p) => p.stack > 0);
  const stackOf = (id) => stacksBefore.find((p) => p.id === id)?.stack;
  notes.seenByPlayers = ctx.entrants.filter((e) => e.lastStack).map((e) => [e.id, e.lastStack, e.out ? 'out' : 'in']);
  notes.survival = { pool, aliveBefore: stacksBefore.length, stacksBefore: stacksBefore.map((p) => [p.id, p.stack, p.bounty]), cut: cut.map((f) => ({ id: f.id, place: f.place, payout: f.payout, stack: stackOf(f.id) })), survivors: stillIn.length };
  check(`exactly the top ${topN} stay in`, stillIn.length === Math.min(topN, stacksBefore.length), { stillIn: stillIn.length });
  check('nobody cut had more chips than a survivor', Math.max(...cut.map((f) => stackOf(f.id) ?? 0)) <= Math.min(...stillIn.map((p) => stackOf(p.id) ?? Infinity)));
  const ordered = [...cut].sort((a, b) => a.place - b.place);
  check('cut players rank by stack', ordered.every((f, i) => i === 0 || (stackOf(ordered[i - 1].id) ?? 0) >= (stackOf(f.id) ?? 0)), ordered.map((f) => [f.place, stackOf(f.id)]));
  check('cut places follow the survivors', ordered.every((f, i) => f.place === stillIn.length + 1 + i), ordered.map((f) => f.place));
  const rolled = sum(cut, (f) => stacksBefore.find((p) => p.id === f.id)?.bounty || 0);
  notes.survival.rolledBounties = rolled;
  check('event completes after the cutoff', await playOut(), { status: row().status });
  await sleep(500);
  const { prizes, bounties } = reconcile();
  const bountyPool = fieldSize * split.bountyShare;
  notes.survival.publishedAfter = await published();
  // Rolled bounties join the collected pool; the guarantee stays a floor.
  const collected = fieldSize * split.prizeShare;
  const expected = Math.max(gtd, collected + rolled);
  check('prizes equal the collected pool plus the rolled bounties (or the guarantee)', prizes === expected, { prizes, collected, rolled, gtd, expected });
  check('bounties paid plus rolled bounties equal the bounty pool', bounties + rolled === bountyPool, { bounties, rolled, bountyPool });
}

/* ------------------------------- shootout ----------------------------------- */
async function runShootout() {
  await openField();
  const t0 = row();
  makeDue({ startAgoMs: 5000, lateRegMin: 0 });
  // policy=duel busts one player per hand, so the field passes through every count.
  ctx.policy = opts.policy === 'duel' ? 'duel' : 'allin';
  ctx.target = 0;
  await seatEveryone();
  const pool = await published();
  for (const e of ctx.entrants) e.firstTable = e.firstTable || e.assigned;
  const firstTables = new Set(ctx.entrants.map((e) => e.firstTable));
  const perTable = [...firstTables].map((id) => ctx.entrants.filter((e) => e.firstTable === id).length);
  notes.pool = pool; notes.roundOneTables = perTable;
  const done = await until(() => row().status === 'completed', Number(opts.wait) || 200_000, 250);
  const stuck = done ? null : roomState();
  check('event completes', !!done, { status: row().status, playersLeft: stuck?.flights?.map((f) => f.players.filter((p) => p.stack > 0).length), finished: stuck?.finished?.length, handForHand: [...ctx.tableStates.values()].at(-1)?.tournament?.handForHand });
  const advanced = ctx.entrants.filter((e) => e.moves.some((m) => m.reason === 'shootout_round'));
  const rounds = Math.max(0, ...ctx.entrants.map((e) => e.moves.filter((m) => m.reason === 'shootout_round').length));
  notes.advanced = advanced.map((e) => ({ id: e.id, moves: e.moves.map((m) => m.reason), stackOnArrival: e.afterMove?.stack, level: e.afterMove?.level }));
  notes.rounds = rounds + 1;
  check('one winner per round-one table advances', advanced.length === firstTables.size, { advanced: advanced.length, tables: firstTables.size });
  check('the advancers come from different round-one tables', new Set(advanced.map((e) => e.firstTable)).size === advanced.length);
  check('every advancer restarts on the starting stack', advanced.every((e) => e.afterMove?.stack === t0.starting_stack), advanced.map((e) => e.afterMove?.stack));
  check('blind level resets for the new round', advanced.every((e) => e.afterMove?.level === 1), advanced.map((e) => e.afterMove?.level));
  const finalists = advanced.filter((e) => e.moves.at(-1).to === advanced[0]?.moves.at(-1).to);
  check('the last round is a single table', finalists.length === advanced.filter((e) => e.moves.filter((m) => m.reason === 'shootout_round').length === rounds).length);
  await sleep(500);
  const { prizeRows } = reconcile({ expectPrizes: pool });
  const expected = ggPayoutTable(fieldSize, pool).map((r) => r.amount).sort((a, b) => b - a);
  const paid = prizeRows.map((x) => x.amount).sort((a, b) => b - a);
  check('paid prizes are exactly the payout table', JSON.stringify(paid) === JSON.stringify(expected), { paid, expected });
  const winnerId = prizeRows.find((x) => x.kind === 'tourney_win')?.user_id;
  check('the champion came through the final table', advanced.some((e) => e.id === winnerId), { winnerId });
  notes.paidToRoundOneLosers = prizeRows.filter((x) => !advanced.some((e) => e.id === x.user_id)).map((x) => x.amount);
}

/* -------------------------------- flipout ----------------------------------- */
async function runFlipout() {
  await openField();
  makeDue({ startAgoMs: 5000, lateRegMin: 0 });
  if (opts.online !== 'none') await seatEveryone();
  const pool = await published();
  notes.pool = pool;
  if (opts.online !== 'none') {
    const refused = await deal(ctx.entrants[0], 'request');
    check('no deal in a flipout', refused.status === 409, { status: refused.status, error: refused.data?.error });
  }
  const done = await until(() => row().status === 'completed', 200_000, 250);
  check('event completes', !!done, { status: row().status, room: done ? undefined : roomState() });
  await sleep(500);
  const { prizeRows } = reconcile({ expectPrizes: pool });
  const expected = ggPayoutTable(fieldSize, pool).map((r) => r.amount).sort((a, b) => b - a);
  const paid = prizeRows.map((x) => x.amount).sort((a, b) => b - a);
  check('paid prizes are exactly the payout table', JSON.stringify(paid) === JSON.stringify(expected), { paid, expected });
  check('one champion', prizeRows.filter((x) => x.kind === 'tourney_win').length === 1);
}

const started = Date.now();
try {
  if (scenario === 'deal') await runDeal();
  else if (scenario === 'cancel-before') await runCancelBefore();
  else if (scenario === 'cancel-pre') await runCancelRunning('pre');
  else if (scenario === 'cancel-itm') await runCancelRunning('itm');
  else if (scenario === 'survival') await runSurvival();
  else if (scenario === 'shootout') await runShootout();
  else await runFlipout();
} catch (err) {
  check('audit ran to the end', false, err.stack?.split('\n').slice(0, 3).join(' | ') || String(err));
} finally {
  await closeSockets();
  ctx.db?.close();
  if (ctx.srv) { await ctx.srv.stop(); fs.rmSync(ctx.srv.dataDir, { recursive: true, force: true }); }
}
const failed = checks.filter((c) => !c.ok);
const result = { scenario, event, players: fieldSize, seconds: Math.round((Date.now() - started) / 1000), hands: ctx.hands.size,
  passed: checks.length - failed.length, failed: failed.length, checks, notes, socketErrors: [...new Set(ctx.errors)] };
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result));
process.exit(failed.length ? 1 : 0);
