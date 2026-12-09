// SPDX-License-Identifier: AGPL-3.0-only
// Second daily run of the seeded GG house events, and a short list of suspected gaps, driven on
// an isolated real server. The SAME funded accounts play an event to completion, the event is
// put back to registering (by the real scheduler when it does so within a short wait, otherwise
// with exactly the UPDATE recurHouseEvent runs), and they play it again. Each run's ledger is
// reconciled on its own, so a payment skipped as a duplicate reference shows as a shortfall.
//
//   node research/tournament-audit/gg-second-run.mjs rerun <event-id> [players] [runs]
//   node research/tournament-audit/gg-second-run.mjs once  <event-id> [players]
//   node research/tournament-audit/gg-second-run.mjs <five-seats|cancel-itm|sat-target-running|sat-target-full>
//
// Exit code 0: every check passed. 1: at least one check failed (see "failed").
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';
import { nextDailyStart } from '../../app/server/tournament-recurrence.js';

const [scenario, argEvent, argPlayers, argRuns] = process.argv.slice(2);
const FUNDS = 1_000_000; // Play Money chips per test account
// How long the scheduler is given to recur a completed event on its own (a 75 s wait was also tried).
const RECUR_WAIT_MS = Number(process.env.AUDIT_RECUR_WAIT_MS) || 6_000;
const RUN_DEADLINE_MS = Number(process.env.AUDIT_DEADLINE_MS) || 150_000;
// Minutes of late registration left open in a replayed run: long enough to register late and re-enter.
const LATE_REG_MIN = 0.4;
const T0 = Date.now();
const log = (...a) => console.error(`[+${Math.round((Date.now() - T0) / 1000)}s]`, ...a);
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
const SAT = 'gg-multi-seat-sat', MASTERS = 'gg-masters-freezeout', DAILY = 'gg-daily-guarantees-nlh', PHOENIX = 'gg-phoenix-rebuy';
const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const checks = [], serverErrors = [], players = [], tables = new Map();
const facts = {};
let srv, db;

const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, ...(detail !== undefined ? { detail } : {}) }); return !!pass; };
const cur = p => tables.get(p.tableId)?.players.find(x => x.id === p.id) || null;
const bal = p => db.prepare('SELECT balance FROM users WHERE id=?').get(p.id).balance / 100;
const row = id => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
const api = id => '/api/tournaments/' + id;
const msg = r => (typeof r?.data === 'object' ? r.data?.error : String(r?.data ?? '')) || '';
const maxTx = () => db.prepare('SELECT COALESCE(MAX(id),0) n FROM transactions').get().n;
const iso = ms => new Date(ms).toISOString();
const sumBy = (rows, kinds) => rows.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + x.amount, 0);
const prizeShare = t => (['BOUNTY', 'MYSTERY'].includes(t.mode) ? t.buyin - t.bounty : t.buyin);
async function until(fn, ms, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return false;
}

async function boot() {
  srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
  srv.child.stderr.on('data', d => serverErrors.push(String(d).trim().slice(0, 400)));
  db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
}

async function mkPlayer() {
  const i = players.length;
  const r = await srv.post('/api/auth/register', { body: { login: `ggrerun_${i}`, nick: `Rerun${i}`, password: 'fixture-password-11' } });
  if (r.status !== 200) throw new Error('account: ' + JSON.stringify(r.data));
  db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS * 100, r.data.user.id);
  const p = { i, id: r.data.user.id, token: r.data.token, policy: 'allin', tableId: null, acted: new Set(), errors: [], sock: null };
  players.push(p);
  return p;
}

async function enter(p, event) {
  const before = bal(p);
  const r = await srv.post(api(event) + '/register', { token: p.token });
  return { ...r, charged: before - bal(p) };
}

/** One socket per player; it follows every table the player is moved to, in any event. */
async function attach(p) {
  if (p.sock) return;
  p.sock = srv.socket(p.token);
  await p.sock.opened;
  p.sock.ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.type === 'error') { p.errors.push(m.error); return; }
    if (m.type === 'table_move') { p.tableId = m.tableId; p.sock.send({ type: 'join_table', tableId: m.tableId }); return; }
    const st = m.state;
    if (m.type !== 'state' || !st?.tournament) return;
    tables.set(st.id, st);
    const key = [st.id, st.handNo, st.turnNo].join(':');
    if (st.actor !== p.id || p.acted.has(key) || p.policy === 'hold') return;
    p.acted.add(key);
    const me = st.players.find(x => x.id === p.id);
    const top = Math.max(...st.players.map(x => x.bet || 0));
    const action = p.policy === 'allin' ? 'allin' : top > (me?.bet || 0) ? 'fold' : 'check';
    p.sock.send({ type: 'action', action, tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
  });
}
/** Leave the table (a finished event's room closes only once nobody is seated or watching), then disconnect. */
async function detach(list) {
  // AUDIT_NO_LEAVE=1: only disconnect, the way a winner who closes the browser does.
  if (process.env.AUDIT_NO_LEAVE !== '1') for (const p of list) if (p.sock && p.tableId) p.sock.send({ type: 'leave_table', tableId: p.tableId });
  await sleep(300);
  await Promise.all(list.filter(p => p.sock).map(p => p.sock.close().catch(() => {})));
  for (const p of list) { p.sock = null; p.tableId = null; p.acted = new Set(); }
}

async function play(p, event, attempts = 40) {
  let r;
  for (let attempt = 0; attempt < attempts; attempt++) {
    r = await srv.post(api(event) + '/play', { token: p.token });
    if (r.status === 200) break;
    await sleep(250);
  }
  if (r.status === 200 && r.data.tableId) { p.tableId = r.data.tableId; p.sock?.send({ type: 'join_table', tableId: p.tableId }); }
  return r;
}

const setRow = (event, set) => {
  const cols = Object.keys(set);
  db.prepare(`UPDATE tournaments SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => set[c]), event);
};
const runState = event => {
  const t = row(event);
  return { status: t.status, entrants: t.entrants, extra_prize_pool: t.extra_prize_pool, reload_pool: t.reload_pool, itm_closed: t.itm_closed,
    registration_closed_at: t.registration_closed_at, start_at: t.start_at,
    reentryRows: db.prepare('SELECT COUNT(*) n FROM tournament_reentries WHERE tournament_id=?').get(event).n,
    awardRows: db.prepare('SELECT COUNT(*) n FROM tourney_award_entries WHERE tournament_id=?').get(event).n,
    regs: db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(event).n,
    roomState: db.prepare('SELECT COUNT(*) n FROM tourney_state WHERE tournament_id=?').get(event).n };
};

/**
 * Register `P` (the last one after the start when `late`), start the event now and play it to
 * completion. Returns this run's own ledger (rows written after `mark`) and what was published.
 */
async function playRun(event, P, runNo, o = {}) {
  const out = { run: runNo, mark: maxTx(), regs: [], reentries: [], refusals: [] };
  const seed = row(event);
  const early = o.late ? P.slice(0, -1) : P, late = o.late ? P.at(-1) : null;
  for (const p of early) { const r = await enter(p, event); out.regs.push({ player: p.i, status: r.status, error: msg(r), charged: r.charged }); }
  out.poolBeforeStart = Number((await srv.get(api(event))).data?.prizePool);
  out.beforeStart = runState(event);
  const startMs = Date.now() - 5000;
  setRow(event, { start_at: iso(startMs), ...(o.tweak?.(seed, startMs) || {}) });
  tables.clear();
  for (const p of early) {
    p.policy = o.startPolicy || 'allin';
    await attach(p);
    const r = await play(p, event);
    if (r.status !== 200) out.refusals.push({ player: p.i, step: 'play', status: r.status, error: msg(r) });
  }
  if (late) {
    const r = await enter(late, event);
    out.lateReg = { player: late.i, status: r.status, error: msg(r), charged: r.charged };
    if (r.status === 200) { late.policy = o.startPolicy || 'allin'; await attach(late); await play(late, event); }
  }
  out.entryRecords = db.prepare('SELECT user_id, entries, early_bird, rebuys, addon FROM tournament_reentries WHERE tournament_id=? ORDER BY user_id').all(event);
  await until(() => P.every(p => cur(p)), 4000);
  out.startStacks = P.map(p => { const me = cur(p); return me ? me.stack + (me.totalBet || 0) : null; });
  if (o.during) await o.during(out);
  let lastPool = NaN, reDone = 0, emptySince = 0;
  const started = Date.now();
  log(event, 'run', runNo, 'started', JSON.stringify({ regs: out.regs.map(r => r.status), late: out.lateReg?.status, state: runState(event) }));
  while (row(event).status !== 'completed' && Date.now() - started < RUN_DEADLINE_MS) {
    await sleep(250);
    // Every entry handed back and nobody seated: the run is void, there is nothing left to play.
    const s = runState(event);
    if (s.entrants === 0 && s.regs === 0 && !P.some(p => cur(p))) { emptySince ||= Date.now(); if (Date.now() - emptySince > 8000) { out.voided = s; break; } } else emptySince = 0;
    const d = (await srv.get(api(event))).data;
    if (row(event).status === 'running' && Number.isFinite(Number(d?.prizePool))) lastPool = Number(d.prizePool);
    if (!(o.reentries > reDone)) continue;
    // Busted designated players buy back in (a seated player is refused without a charge).
    for (const p of P.slice(0, 4)) {
      if (reDone >= o.reentries || cur(p)?.stack > 0) continue;
      const r = await enter(p, event);
      if (r.status === 200) { reDone += 1; out.reentries.push({ player: p.i, charged: r.charged, reentry: r.data.reentry }); await play(p, event, 8); }
      else if (!/Already registered/.test(msg(r)) && !out.refusals.some(x => x.player === p.i && x.error === msg(r))) out.refusals.push({ player: p.i, step: 're-entry', status: r.status, error: msg(r) });
    }
  }
  const t = row(event);
  const tx = db.prepare('SELECT id, user_id, kind, amount, currency, reference, tournament_id FROM transactions WHERE id>? ORDER BY id').all(out.mark);
  const own = tx.filter(x => x.tournament_id === event);
  const byKind = {};
  for (const x of tx) { const k = `${x.tournament_id === event ? '' : (x.tournament_id || '-') + ':'}${x.kind}/${x.currency}`; byKind[k] = (byKind[k] || 0) + x.amount; }
  Object.assign(out, { status: t.status, seconds: Math.round((Date.now() - started) / 1000), pool: lastPool, extraAtEnd: t.extra_prize_pool,
    entries: own.filter(x => x.kind === 'tourney_buyin').length, prizes: sumBy(own, PRIZE_KINDS), bounties: sumBy(own, BOUNTY_KINDS),
    bountyRows: own.filter(x => BOUNTY_KINDS.includes(x.kind)).length,
    seatWinners: [...new Set(own.filter(x => x.kind === 'tourney_win' && x.amount === 0).map(x => x.user_id))],
    ticketed: own.filter(x => x.kind === 'satellite_win' && x.currency === 'TICKET').map(x => x.user_id),
    bubbleRows: own.filter(x => x.kind === 'bubble_protection').length, byKind,
    refundsInRun: own.filter(x => x.kind === 'tourney_refund').map(x => [x.user_id, x.amount]),
    socketErrors: [...new Set(P.flatMap(p => p.errors))] });
  for (const p of P) p.errors = [];
  log(event, 'run', runNo, 'ended', t.status, out.seconds + 's', JSON.stringify(byKind), out.voided ? 'VOIDED' : '');
  if (t.status !== 'completed') {
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    const room = saved ? JSON.parse(saved) : null;
    out.stuck = room && { finished: room.finished, flights: room.flights?.map(f => f.players.map(q => [q.id, q.stack])) };
  }
  return out;
}

/**
 * Recurrence. First the scheduler on its own for RECUR_WAIT_MS. Then an unseated account opens
 * the finished event (POST /play), which disposes the finished room; the scheduler recurs the
 * event on its next tick. Only if neither happens: recurHouseEvent's own UPDATE.
 */
async function recur(event) {
  if (await until(() => row(event).status === 'registering', RECUR_WAIT_MS, 250)) { log(event, 'recurred by the scheduler'); return 'scheduler'; }
  const nudge = await srv.post(api(event) + '/play', { token: players[0].token });
  log(event, 'not recurred by the scheduler alone within', RECUR_WAIT_MS, 'ms; unseated POST /play ->', nudge.status, msg(nudge));
  if (await until(() => row(event).status === 'registering', 6000, 250))
    return `scheduler, but only after an unseated account opened the finished event (POST /play -> ${nudge.status}); not on its own within ${RECUR_WAIT_MS} ms`;
  const t = row(event);
  const res = db.prepare("UPDATE tournaments SET status='registering', start_at=?, entrants=0 WHERE id=? AND status='completed'")
    .run(nextDailyStart(t.start_at, Date.now()), event);
  return res.changes ? 'manual-sql' : 'not-completed:' + t.status;
}

function reconcile(tag, t, run) {
  check(`${tag}: completed`, run.status === 'completed', { status: run.status, seconds: run.seconds, stuck: run.stuck });
  check(`${tag}: no socket errors`, run.socketErrors.length === 0, run.socketErrors);
  if (t.mode === 'SATELLITE') {
    check(`${tag}: every satellite seat is credited as a ticket`, run.seatWinners.length > 0 && run.seatWinners.every(id => run.ticketed.includes(id)),
      { seatWinners: run.seatWinners, ticketed: run.ticketed });
    return;
  }
  check(`${tag}: placement prizes equal the published pool`, run.prizes === run.pool, { prizes: run.prizes, pool: run.pool, entries: run.entries });
  if (['BOUNTY', 'MYSTERY'].includes(t.mode) && t.bounty_variant !== 'ocean_ko')
    check(`${tag}: bounty credits equal the bounty stakes collected`, run.bounties === run.entries * t.bounty,
      { paid: run.bounties, staked: run.entries * t.bounty, rows: run.bountyRows, shortfall: run.entries * t.bounty - run.bounties });
}

// ---- A. The same accounts play the same event twice (or more) ----
async function rerun(event, n, runs = 2) {
  await boot();
  const seed = row(event);
  if (!seed) throw new Error('Unknown catalog event ' + event);
  const P = [];
  for (let i = 0; i < n; i++) P.push(await mkPlayer());
  const isSat = seed.mode === 'SATELLITE';
  // The pool is this run's entries only (no guarantee), except a satellite, whose seats come from it.
  const base = () => (isSat ? { late_reg: LATE_REG_MIN } : { gtd: 0, late_reg: LATE_REG_MIN });
  let breakStart = 0;
  const first = {
    late: true,
    reentries: seed.reentry_max ? (seed.reentry_max < 0 ? 5 : 4) : 0,
    tweak: (t, startMs) => {
      if (event !== PHOENIX) return base();
      breakStart = Math.ceil((startMs + 70_000) / 60_000) * 60_000;
      return { ...base(), late_reg: 3, blind_speed: 1, rebuy_until_level: 1, break_sync_min: new Date(breakStart).getUTCMinutes(), break_len_min: 1 };
    },
    ...(event === PHOENIX ? { startPolicy: 'fold', during: async out => {
      out.rebuys = [];
      for (const p of P.slice(0, 3)) { const b = bal(p); const r = await srv.post(api(event) + '/rebuy', { token: p.token }); out.rebuys.push({ player: p.i, status: r.status, error: msg(r), charged: b - bal(p) }); }
      await until(() => Date.now() > breakStart + 2500, 150_000, 250);
      out.addons = [];
      for (const p of P.slice(0, 2)) { const b = bal(p); const r = await srv.post(api(event) + '/addon', { token: p.token }); out.addons.push({ player: p.i, status: r.status, error: msg(r), charged: b - bal(p) }); }
      out.extraAfterReloads = row(event).extra_prize_pool;
      for (const p of P) p.policy = 'allin';
    } } : {}),
  };
  const results = [];
  results.push(await playRun(event, P, 1, first));
  reconcile('run 1', seed, results[0]);
  if (event === PHOENIX) check('run 1: rebuys and an add-on were bought (pool grew)', results[0].extraAfterReloads > 0,
    { rebuys: results[0].rebuys, addons: results[0].addons, extra: results[0].extraAfterReloads });
  if (seed.reentry_max) check('run 1: re-entries were bought', results[0].reentries.length > 0, { reentries: results[0].reentries.length, refusals: results[0].refusals });
  facts.recurredBy = [];
  for (let runNo = 2; runNo <= runs; runNo++) {
    const prev = results.at(-1);
    await detach(P);
    if (isSat && seed.target_tournament_id === MASTERS && process.env.AUDIT_SKIP_TARGET_CYCLE !== '1') await playTargetBetweenRuns(P, runNo);
    const how = await recur(event);
    facts.recurredBy.push(how);
    const fresh = runState(event);
    const mark = maxTx();
    const frozen = JSON.stringify(db.prepare('SELECT * FROM transactions WHERE id<=? ORDER BY id').all(mark));
    const tag = `run ${runNo}`;
    check(`${tag}: event is back in registration`, fresh.status === 'registering', { how, ...fresh });
    check(`${tag}: per-run state is reset (pool extras, registration close, entry records, room)`,
      fresh.entrants === 0 && fresh.extra_prize_pool === 0 && fresh.reload_pool === 0 && fresh.itm_closed === 0 && fresh.registration_closed_at === 0
      && fresh.reentryRows === 0 && fresh.awardRows === 0 && fresh.regs === 0 && fresh.roomState === 0, fresh);
    if (event === PHOENIX) setRow(event, { blind_speed: seed.blind_speed, rebuy_until_level: seed.rebuy_until_level, break_sync_min: seed.break_sync_min, break_len_min: seed.break_len_min });
    const run = await playRun(event, P, runNo, { late: true, reentries: seed.reentry_max ? 2 : 0, tweak: base });
    results.push(run);
    const price = seed.buyin + seed.fee;
    check(`${tag}: every account can register again`, run.regs.every(r => r.status === 200 && r.charged === price), run.regs.filter(r => r.status !== 200 || r.charged !== price));
    check(`${tag}: late registration is open after the start`, run.lateReg?.status === 200, run.lateReg);
    if (!isSat) check(`${tag}: published pool before the start is this run's entries only`, run.poolBeforeStart === run.regs.filter(r => r.status === 200).length * prizeShare(seed),
      { published: run.poolBeforeStart, entries: run.regs.filter(r => r.status === 200).length, share: prizeShare(seed), extra: run.beforeStart.extra_prize_pool });
    const lateId = P.at(-1).id;
    const stale = run.entryRecords.filter(r => r.rebuys !== 0 || r.addon !== 0 || r.early_bird !== (r.user_id === lateId ? 0 : 1));
    check(`${tag}: entry records start fresh (one entry, no rebuys/add-on, early bird only for pre-start entries)`,
      run.entryRecords.length === P.length && stale.length === 0 && run.entryRecords.every(r => r.entries >= 1), { rows: run.entryRecords.length, stale });
    if (seed.early_bird_pct) {
      const bonus = Math.floor(seed.starting_stack * seed.early_bird_pct / 100);
      check(`${tag}: early-bird chips only for this run's pre-start entries`, run.startStacks.every((s, i) => s === null || s === seed.starting_stack + (i === P.length - 1 ? 0 : bonus)), run.startStacks);
    }
    if (seed.reentry_max) check(`${tag}: re-entry is available again`, run.reentries.length > 0, { reentries: run.reentries.length, refusals: run.refusals });
    reconcile(tag, seed, run);
    check(`${tag}: earlier runs' ledger rows are untouched`, JSON.stringify(db.prepare('SELECT * FROM transactions WHERE id<=? ORDER BY id').all(mark)) === frozen);
    if (isSat) {
      const receipts = db.prepare("SELECT user_id, status, entry_id, detail, updated_at FROM satellite_target_receipts WHERE source_tournament_id=?").all(event);
      const targetRegs = db.prepare('SELECT user_id, entry_id FROM tourney_regs WHERE tournament_id=?').all(seed.target_tournament_id).map(r => r.user_id);
      const redeemed = db.prepare("SELECT user_id FROM transactions WHERE id>? AND kind='satellite_target_redeem'").all(run.mark).map(r => r.user_id);
      facts[`run${runNo}Target`] = { target: runState(seed.target_tournament_id), seatWinners: run.seatWinners, targetRegs, redeemed, receipts,
        tickets: db.prepare(`SELECT id, tickets FROM users WHERE id IN (${P.map(p => p.id).join(',')})`).all() };
      check(`${tag}: every seat winner is registered in the target event`, run.seatWinners.length > 0 && run.seatWinners.every(id => targetRegs.includes(id)),
        { seatWinners: run.seatWinners, targetRegs, redeemedThisRun: redeemed });
    }
    void prev;
  }
  const dup = db.prepare('SELECT user_id, reference, COUNT(*) n FROM transactions WHERE tournament_id=? AND reference IS NOT NULL GROUP BY user_id, reference HAVING n>1').all(event);
  check('ledger references unique per user across runs', dup.length === 0, dup.slice(0, 5));
  check('no negative balances', db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n === 0);
  return { event, players: n, runs: results.map(({ entryRecords, regs, ...r }) => ({ ...r, registered: regs.filter(x => x.status === 200).length })) };
}

/** A daily cycle: the satellite's target runs (its seat winners play it) and repeats before the satellite's next run. */
async function playTargetBetweenRuns(P, runNo) {
  const regs = db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=?').all(MASTERS).map(r => r.user_id);
  const field = P.filter(p => regs.includes(p.id));
  const note = { seated: field.map(p => p.i) };
  if (field.length >= 2) {
    const mark = maxTx();
    setRow(MASTERS, { start_at: iso(Date.now() - 5000), late_reg: 0 });
    tables.clear();
    for (const p of field) { p.policy = 'allin'; await attach(p); const r = await play(p, MASTERS); if (r.status !== 200) note.playError = [r.status, msg(r)]; }
    note.completed = await until(() => row(MASTERS).status === 'completed', 120_000, 250);
    const tx = db.prepare('SELECT kind, amount, currency FROM transactions WHERE id>? AND tournament_id=?').all(mark, MASTERS);
    note.prizesPaid = sumBy(tx, PRIZE_KINDS);
    await detach(field);
    note.recurredBy = await recur(MASTERS);
    note.after = runState(MASTERS);
  }
  facts[`targetBeforeRun${runNo}`] = note;
}

// ---- once: one plain run (bubble protection, Step 1 ticket) ----
async function once(event, n) {
  await boot();
  const seed = row(event);
  const P = [];
  for (let i = 0; i < n; i++) P.push(await mkPlayer());
  const run = await playRun(event, P, 1, { tweak: () => (seed.mode === 'SATELLITE' ? { late_reg: 0 } : { gtd: 0, late_reg: 0 }) });
  reconcile('run 1', seed, run);
  const paid = db.prepare(`SELECT user_id, SUM(amount) total FROM transactions WHERE id>? AND tournament_id=? AND kind IN ('tourney_payout','tourney_win') AND amount>0 GROUP BY user_id`).all(run.mark, event);
  facts.bubble = { advertised: seed.bubble_protection, entries: run.entries, paidPlaces: paid.length, bubbleProtectionRows: run.bubbleRows,
    refundRows: db.prepare("SELECT COUNT(*) n FROM transactions WHERE id>? AND tournament_id=? AND kind IN ('tourney_refund','bubble_protection')").get(run.mark, event).n };
  if (seed.bubble_protection) check('bubble protection: the first player out of the money gets the buy-in back', facts.bubble.refundRows > 0, facts.bubble);
  if (seed.mode === 'SATELLITE') {
    facts.ticket = { name: seed.ticket, target: seed.target_tournament_id || null, winners: run.seatWinners, ticketed: run.ticketed,
      receipts: db.prepare('SELECT user_id, status, detail FROM satellite_target_receipts WHERE source_tournament_id=?').all(event),
      holders: db.prepare('SELECT id, tickets FROM users WHERE tickets>0').all(),
      eventsNamedLikeTicket: db.prepare('SELECT id, name, status FROM tournaments WHERE name LIKE ? OR id LIKE ?').all('%Step 2%', '%step2%') };
    check('satellite ticket can be used: a bound target or an event it enters exists', !!seed.target_tournament_id || facts.ticket.eventsNamedLikeTicket.length > 0, facts.ticket);
  }
  return { event, players: n, run: (({ entryRecords, regs, ...r }) => r)(run) };
}

// ---- B1: five events registered before any starts; all five start ----
async function fiveSeats() {
  await boot();
  const events = [MASTERS, 'gg-mystery-bounty-main', 'gg-bounty-hunters-pko', 'gg-nstack-3', PHOENIX];
  const a = await mkPlayer(), b = await mkPlayer();
  for (const p of [a, b]) { p.policy = 'fold'; await attach(p); }
  const pre = [];
  for (const id of events) { pre.push([id, (await enter(a, id)).status]); await enter(b, id); }
  const seats = [];
  for (const id of events) {
    setRow(id, { start_at: iso(Date.now() - 2000) });
    const r = await srv.post(api(id) + '/play', { token: a.token });
    seats.push({ id, status: r.status, tableId: r.data?.tableId || null, error: msg(r) });
    await srv.post(api(id) + '/play', { token: b.token });
  }
  await sleep(2500); // let the scheduler start whatever /play refused
  const again = [];
  for (const id of events) { const r = await srv.post(api(id) + '/play', { token: a.token }); again.push({ id, status: r.status, tableId: r.data?.tableId || null, error: msg(r), eventStatus: row(id).status }); }
  const liveSeats = new Set(again.filter(s => s.status === 200 && s.tableId).map(s => s.tableId)).size;
  facts.fiveSeats = { preRegistered: pre, firstPlay: seats, afterSchedulerTick: again, liveSeats, balance: bal(a),
    refunds: db.prepare("SELECT tournament_id, kind, amount FROM transactions WHERE user_id=? AND kind LIKE '%refund%'").all(a.id) };
  check('a player never holds more than four live tournament seats', liveSeats <= 4, { liveSeats });
  check('five registrations before the start are not all accepted', pre.filter(x => x[1] === 200).length <= 4, pre);
  return {};
}

// ---- B4: admin cancel of a running re-entry event after a player busted in the money ----
async function cancelItm() {
  await boot();
  const event = DAILY, seed = row(event);
  const P = [];
  for (let i = 0; i < 8; i++) P.push(await mkPlayer());
  const mark = maxTx();
  for (const p of P) await enter(p, event);
  setRow(event, { start_at: iso(Date.now() - 5000), gtd: 0 });
  for (const p of P) { p.policy = 'fold'; await attach(p); await play(p, event); }
  const view = async () => { const d = (await srv.get(api(event))).data; return { left: d.playersLeft, paid: d.placesPaid, pool: d.prizePool }; };
  let v = await view(); const trace = [];
  const deadline = Date.now() + 200_000;
  // One knockout at a time: only the two lowest seated accounts shove, everyone else folds.
  while (row(event).status === 'running' && Date.now() < deadline) {
    v = await view();
    if (trace.at(-1) !== v.left) trace.push(v.left);
    if (v.left <= Math.max(2, v.paid - 1)) break;
    const alive = P.filter(p => cur(p)?.stack > 0 || cur(p)?.totalBet > 0).slice(0, 2).map(p => p.id);
    for (const p of P) p.policy = alive.includes(p.id) ? 'allin' : 'fold';
    await sleep(150);
  }
  for (const p of P) p.policy = 'fold';
  await sleep(2500);
  v = await view();
  const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
  const finished = (saved ? JSON.parse(saved).finished : []) || [];
  const before = { ...v, status: row(event).status, trace, finished: finished.map(f => ({ id: f.id, place: f.place, payout: f.payout })) };
  const inMoney = v.left > 0 && v.left <= v.paid;
  const detail = (await srv.get(api(event))).data;
  const table = (detail.payouts || detail.prizes || []).map(x => x.amount ?? x);
  const admin = await srv.login('admin', 'admin123');
  const cancel = await srv.post(`/api/admin/tournaments/${event}/cancel`, { token: admin });
  const tx = db.prepare('SELECT user_id, kind, amount FROM transactions WHERE id>? AND tournament_id=? ORDER BY id').all(mark, event);
  const credits = {};
  for (const x of tx) if (x.amount > 0) credits[x.user_id] = (credits[x.user_id] || 0) + x.amount;
  const collected = -sumBy(tx, ['tourney_buyin']) - tx.filter(x => x.kind === 'tourney_buyin').length * seed.fee;
  const paidOut = tx.filter(x => x.amount > 0).reduce((s, x) => s + x.amount, 0);
  const bustedInMoney = finished.filter(f => f.place <= v.paid).map(f => ({ id: f.id, place: f.place, recordedPayout: f.payout, credited: credits[f.id] || 0 }));
  facts.cancel = { before, inMoney, payoutTable: table, cancel: { status: cancel.status, data: cancel.data }, credits, prizeMoneyCollected: collected, paidOut,
    feesKeptOrReturned: paidOut - collected, bustedInMoney, after: runState(event) };
  check('scenario reached: running, in the money, one player already out in a paid place', before.status === 'running' && inMoney && bustedInMoney.length > 0, before);
  check('cancel accepted', cancel.status === 200, { status: cancel.status, error: msg(cancel) });
  check('players who busted in the money are paid their deferred prize on cancel', bustedInMoney.length > 0 && bustedInMoney.every(f => f.credited > 0), bustedInMoney);
  check('cancel returns at least the prize money collected', paidOut >= collected, { paidOut, collected });
  return {};
}

// ---- B5: multi-seat satellite finishing while its target is running or full ----
async function satTarget(mode) {
  await boot();
  const seed = row(SAT);
  const P = [];
  for (let i = 0; i < 5; i++) P.push(await mkPlayer());
  const x = await mkPlayer(), y = await mkPlayer();
  for (const p of [x, y]) { const r = await enter(p, MASTERS); if (r.status !== 200) throw new Error('target entry: ' + msg(r)); }
  if (mode === 'full') setRow(MASTERS, { max_players: 2 });
  else {
    setRow(MASTERS, { start_at: iso(Date.now() - 5000) });
    for (const p of [x, y]) { p.policy = 'fold'; await attach(p); await play(p, MASTERS); }
  }
  const targetBefore = runState(MASTERS);
  const savedTables = new Map(tables);
  const run = await playRun(SAT, P, 1, { tweak: () => ({ late_reg: 0 }) });
  for (const [k, val] of savedTables) if (!tables.has(k)) tables.set(k, val);
  const receipts = db.prepare('SELECT user_id, status, detail FROM satellite_target_receipts WHERE source_tournament_id=?').all(SAT);
  const tickets = db.prepare(`SELECT id, tickets, balance/100 AS chips FROM users WHERE id IN (${run.seatWinners.join(',') || 0})`).all();
  const targetRegs = db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=?').all(MASTERS).map(r => r.user_id);
  facts.satTarget = { mode, targetBefore, targetAfter: runState(MASTERS), seatWinners: run.seatWinners, ticketed: run.ticketed, receipts, tickets, targetRegs, byKind: run.byKind,
    seatValue: seed.target_buyin };
  check('satellite completed', run.status === 'completed', { status: run.status });
  check(`target ${mode}: seat winners end with a seat, or with the seat's value in chips`,
    run.seatWinners.length > 0 && run.seatWinners.every(id => targetRegs.includes(id) || (run.byKind['tourney_payout/PLAY'] || 0) > 0), { receipts, tickets });
  return { run: (({ entryRecords, regs, ...r }) => r)(run) };
}

const run = {
  rerun: () => rerun(argEvent, Number(argPlayers) || (argEvent === SAT ? 5 : 8), Number(argRuns) || 2),
  once: () => once(argEvent, Number(argPlayers) || 8),
  'five-seats': fiveSeats, 'cancel-itm': cancelItm,
  'sat-target-running': () => satTarget('running'), 'sat-target-full': () => satTarget('full'),
}[scenario];
if (!run || (['rerun', 'once'].includes(scenario) && !argEvent)) {
  console.error('usage: gg-second-run.mjs rerun|once <event-id> [players] [runs]  |  five-seats | cancel-itm | sat-target-running | sat-target-full');
  process.exit(2);
}

let result = {};
try {
  result = await run() || {};
} catch (err) {
  check('scenario ran to its end', false, String(err?.stack || err).slice(0, 700));
} finally {
  await Promise.all(players.filter(p => p.sock).map(p => p.sock.close().catch(() => {})));
  db?.close();
  if (srv) { await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true }); }
}
const failed = checks.filter(c => !c.pass);
const report = { scenario, event: argEvent || null, passed: checks.length - failed.length, failed, facts, result,
  serverErrors: [...new Set(serverErrors)].slice(0, 12), checks: checks.map(c => `${c.pass ? 'PASS' : 'FAIL'} ${c.name}`) };
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit(failed.length ? 1 : 0);
