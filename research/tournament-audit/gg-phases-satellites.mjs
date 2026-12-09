// SPDX-License-Identifier: AGPL-3.0-only
// Audits PHASED (Day 1 -> Final) events and SATELLITES on an isolated real server.
// Funded test accounts register over HTTP and play over WebSockets; the script then
// reconciles qualifiers, carried stacks, seats, tickets and the wallet ledger.
//
//   node research/tournament-audit/gg-phases-satellites.mjs weekender [players=40] [strategy=duel]
//   node research/tournament-audit/gg-phases-satellites.mjs multiseat [players=12] [strategy=allin]
//   node research/tournament-audit/gg-phases-satellites.mjs step1     [players=8]  [strategy=allin]
//
// Strategies (deterministic, no randomness in this script):
//   allin  every actor moves all-in
//   duel   two designated players per table shove each hand, the rest check or fold,
//          so the field shrinks about one player per table per hand
//
// Exit code 0: every check passed. 1: at least one check failed (see "findings").
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

const scenario = process.argv[2];
const DEFAULT_PLAYERS = { weekender: 40, multiseat: 12, step1: 8 };
const DEFAULT_STRATEGY = { weekender: 'duel', multiseat: 'allin', step1: 'allin' };
if (!DEFAULT_PLAYERS[scenario]) {
  console.error('usage: gg-phases-satellites.mjs <weekender|multiseat|step1> [players] [allin|duel]');
  process.exit(2);
}
const players = Number(process.argv[3]) || DEFAULT_PLAYERS[scenario];
const strategy = process.argv[4] || DEFAULT_STRATEGY[scenario];
const DEADLINE_MS = Number(process.env.AUDIT_DEADLINE_MS) || 240_000;
const FUNDS_CENTS = 100_000 * 100;
const PASSWORD = 'fixture-password-11';
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];

const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
db.exec('PRAGMA busy_timeout = 5000');

const findings = [], checks = [], sockets = [];
/** Close a socket once; a second close() on a closed socket would never resolve. */
const closeOnce = (sock) => {
  if (sock.closing) return sock.closing;
  sock.closing = Promise.race([sock.close().catch(() => {}), sleep(2000)]);
  return sock.closing;
};
/** Record one named check; a failed one becomes a finding. */
function check(name, ok, detail = '') {
  checks.push({ name, ok: !!ok, ...(detail !== '' ? { detail } : {}) });
  if (!ok) findings.push(name + (detail !== '' ? ' :: ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''));
}
const row = (id) => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
const txOf = (id) => db.prepare('SELECT id, user_id, kind, amount, currency, reference, session_id FROM transactions WHERE tournament_id=? ORDER BY id').all(id);
const userRow = (id) => db.prepare('SELECT id, balance, tickets FROM users WHERE id=?').get(id);
const short = (r) => ({ status: r.status, error: r.data?.error, tableId: r.data?.tableId, ok: r.data?.ok });
const sumBy = (rows, pick) => rows.reduce((s, x) => s + pick(x), 0);
const makeDue = (id, lateReg = 0) => db.prepare('UPDATE tournaments SET start_at=?, late_reg=? WHERE id=?')
  .run(new Date(Date.now() - 5000).toISOString(), lateReg, id);

async function makeAccounts(prefix, count) {
  const list = [];
  for (let i = 0; i < count; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `${prefix}_${i}`, nick: `${prefix}${i}`, password: PASSWORD } });
    if (r.status !== 200) throw new Error('register account: ' + JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS_CENTS, r.data.user.id);
    list.push({ id: r.data.user.id, token: r.data.token, nick: `${prefix}${i}` });
  }
  return list;
}

async function registerAll(event, entrants) {
  for (const e of entrants) {
    const reg = await srv.post(`/api/tournaments/${event}/register`, { token: e.token });
    if (reg.status !== 200) throw new Error(`register ${e.nick} into ${event}: ${reg.status} ${JSON.stringify(reg.data)}`);
  }
}

/** The move a player makes when it is their turn. */
function decide(st, me, mode) {
  if (mode === 'allin') return 'allin';
  const live = st.players.filter((p) => !p.empty && p.inHand && (p.stack + (p.totalBet || 0)) > 0).map((p) => p.id).sort((a, b) => a - b);
  const pair = live.length <= 2 ? live : [live[st.handNo % live.length], live[(st.handNo + 1) % live.length]];
  if (pair.includes(me)) return 'allin';
  const mine = st.players.find((p) => p.id === me);
  return (Number(st.currentBet) || 0) > (Number(mine?.bet) || 0) ? 'fold' : 'check';
}

/**
 * Seat `entrants` in a due event and play it until it completes (or the deadline passes).
 * `onTick(ctx)` runs about four times a second while the event is running.
 */
async function playEvent(event, entrants, { mode = strategy, onTick = null, deadlineMs = DEADLINE_MS, redue = false } = {}) {
  const ctx = { event, hands: 0, errors: [], lastState: new Map(), firstSeen: new Map(), lastSeenAt: new Map(), moves: 0, playResponses: [], aliveTrace: [], msgTypes: new Set(), mine: [] };
  for (const e of entrants) {
    const sock = srv.socket(e.token); sockets.push(sock); ctx.mine.push(sock); await sock.opened;
    const acted = new Set(); const tables = new Set();
    sock.ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      ctx.msgTypes.add(m.type);
      if (m.type === 'error') { if (!m.stale) ctx.errors.push(m.error); return; }
      if (m.type === 'table_move') { ctx.moves += 1; tables.add(m.tableId); sock.send({ type: 'join_table', tableId: m.tableId }); return; }
      const st = m.state;
      if (m.type !== 'state' || !st?.tournament || !tables.has(st.id) || !String(st.id).includes(event)) return;
      ctx.hands = Math.max(ctx.hands, Number(st.handNo) || 0);
      ctx.lastState.set(st.id, st);
      for (const p of st.players) if (!p.empty && (p.stack > 0 || p.inHand)) ctx.lastSeenAt.set(p.id, Date.now());
      for (const p of st.players) {
        if (p.empty || ctx.firstSeen.has(p.id) || !st.handNo) continue;
        // The first state seen can be the end of a hand: a pot already won is taken off again,
        // so this is the stack the player sat down with.
        ctx.firstSeen.set(p.id, { handNo: st.handNo, chips: p.stack + (p.totalBet || 0) - (p.winAmount || 0), tableId: st.id });
      }
      const key = [st.id, st.handNo, st.turnNo].join(':');
      if (st.actor === e.id && !acted.has(key)) {
        acted.add(key);
        sock.send({ type: 'action', action: decide(st, e.id, mode), tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
      }
    });
    let play;
    for (let attempt = 0; attempt < 40; attempt++) {
      // `redue`: the scheduler may have moved an unopened event to tomorrow; bring it back and open it at once.
      if (redue && row(event).status === 'registering') makeDue(event);
      play = await srv.post(`/api/tournaments/${event}/play`, { token: e.token });
      if (play.status === 200) break;
      await sleep(redue ? 50 : 500);
    }
    ctx.playResponses.push({ id: e.id, ...short(play) });
    if (play.status !== 200) throw new Error(`play ${e.nick} in ${event}: ${play.status} ${JSON.stringify(play.data)}`);
    tables.add(play.data.tableId); sock.send({ type: 'join_table', tableId: play.data.tableId });
  }
  const started = Date.now();
  let tick = 0;
  while (Date.now() - started < deadlineMs && row(event)?.status !== 'completed') {
    await sleep(250);
    if (tick++ % 2 === 0) {
      const left = (await srv.get(`/api/tournaments/${event}`)).data?.playersLeft;
      if (Number.isFinite(left) && ctx.aliveTrace.at(-1) !== left) { ctx.aliveTrace.push(left); ctx.aliveChangedAt = Date.now(); }
    }
    if (onTick) await onTick(ctx);
  }
  ctx.seconds = Math.round((Date.now() - started) / 1000);
  ctx.status = row(event)?.status;
  // How long the field size had stood still when the wait ended (a stall, not a slow run).
  ctx.stalledSeconds = ctx.aliveChangedAt ? Math.round((Date.now() - ctx.aliveChangedAt) / 1000) : null;
  if (ctx.status !== 'completed') {
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    ctx.stuckRoom = saved ? JSON.parse(saved) : null;
  }
  ctx.errors = [...new Set(ctx.errors)];
  await Promise.all(ctx.mine.map(closeOnce));
  return ctx;
}

/** Ticket wallet versus TICKET ledger for every listed account. */
function ticketAudit(accounts, before) {
  const out = [];
  for (const a of accounts) {
    const ledger = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE user_id=? AND currency='TICKET'").get(a.id).n;
    const now = userRow(a.id).tickets;
    if (ledger !== 0 || now !== before.get(a.id)) out.push({ id: a.id, before: before.get(a.id), now, ledger, agrees: now - before.get(a.id) === ledger });
  }
  return out;
}

const result = { scenario, players, strategy };

/* ------------------------------- The Weekender ------------------------------- */
async function weekender() {
  const DAY1 = 'gg-weekender-day1a', FINAL = 'gg-weekender-final';
  const day1 = row(DAY1), fin = row(FINAL);
  const field = await makeAccounts('wk', players);
  const [outsider] = await makeAccounts('out', 1);
  await registerAll(DAY1, field);
  const target = Math.max(1, Math.ceil(players * (day1.day1_advance_pct / 100)));
  const chipsInPlay = players * day1.starting_stack;

  // The final is closed to everyone before any flight has finished.
  const early = { register: short(await srv.post(`/api/tournaments/${FINAL}/register`, { token: outsider.token })),
    play: short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: outsider.token })) };
  check('final: outsider cannot register before Day 1', early.register.status !== 200, early.register);
  check('final: outsider cannot play before Day 1', early.play.status !== 200, early.play);

  makeDue(DAY1);
  const d1 = await playEvent(DAY1, field);
  const quals = db.prepare('SELECT * FROM tournament_phase_qualifiers WHERE phase_group=? ORDER BY stack DESC').all(day1.phase_group);
  const qualIds = new Set(quals.map((q) => q.user_id));
  const d1tx = txOf(DAY1);
  const d1Prizes = sumBy(d1tx.filter((x) => PRIZE_KINDS.includes(x.kind)), (x) => x.amount);
  const overshoot = d1.aliveTrace.filter((n) => n <= target);
  result.day1 = { status: d1.status, hands: d1.hands, seconds: d1.seconds, target, aliveTrace: d1.aliveTrace,
    qualifiers: quals.map((q) => ({ id: q.user_id, stack: q.stack })), chipsInPlay,
    carried: sumBy(quals, (q) => q.stack), buyins: d1tx.filter((x) => x.kind === 'tourney_buyin').length,
    collected: -sumBy(d1tx.filter((x) => x.kind === 'tourney_buyin'), (x) => x.amount), prizes: d1Prizes, errors: d1.errors };
  if (d1.stuckRoom) result.day1.stuckRoom = d1.stuckRoom;
  check('day1: completed', d1.status === 'completed', `status ${d1.status} after ${d1.seconds}s, field unchanged for the last ${d1.stalledSeconds}s, alive trace ${d1.aliveTrace.join('>')}`);
  if (d1.status !== 'completed') return;
  check('day1: qualifiers recorded', quals.length > 0, `rows ${quals.length}`);
  check(`day1: ends at the top ${day1.day1_advance_pct}% (${target} of ${players}), not played down to one`,
    quals.length <= target && quals.length >= Math.min(target, 2), `qualifiers ${quals.length}, target ${target}, alive trace ${d1.aliveTrace.join('>')}`);
  check('day1: stopped the first time the field reached the target', overshoot.length <= 1, `alive trace ${d1.aliveTrace.join('>')}`);
  check('day1: carried stacks hold every chip in play', sumBy(quals, (q) => q.stack) === chipsInPlay,
    `carried ${sumBy(quals, (q) => q.stack)} vs in play ${chipsInPlay}`);
  check('day1: pays no cash', d1Prizes === 0, `prizes ${d1Prizes}`);
  check('day1: no socket errors', d1.errors.length === 0, d1.errors.join(' | '));

  // Gate: a player who busted Day 1 and an account that never played are both shut out.
  const busted = field.filter((e) => !qualIds.has(e.id));
  const qualified = field.filter((e) => qualIds.has(e.id));
  const gateWho = [['busted', busted[0]], ['outsider', outsider]];
  const gate = {};
  const probeGate = async (label) => {
    for (const [who, acct] of gateWho) {
      if (!acct) continue;
      const before = userRow(acct.id).balance;
      const reg = short(await srv.post(`/api/tournaments/${FINAL}/register`, { token: acct.token }));
      const play = short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: acct.token }));
      gate[`${label}:${who}`] = { reg, play };
      check(`final gate (${label}): ${who} cannot register`, reg.status !== 200, reg);
      check(`final gate (${label}): ${who} cannot play`, play.status !== 200, play);
      check(`final gate (${label}): ${who} balance untouched`, userRow(acct.id).balance === before);
    }
  };
  await probeGate('before start');
  const earlyQual = qualified[0] ? short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: qualified[0].token })) : null;
  check('final: a qualifier cannot start it before its scheduled time', earlyQual && earlyQual.status !== 200, earlyQual);

  // Bring the final to its start time. No qualifier has opened it yet.
  makeDue(FINAL);
  const dueAt = row(FINAL).start_at;
  await sleep(3500);
  const autoStarted = row(FINAL).status, movedTo = row(FINAL).start_at;
  result.finalAutoStart = { status: autoStarted, dueAt, startAtAfterWait: movedTo, movedHours: Math.round((Date.parse(movedTo) - Date.parse(dueAt)) / 360000) / 10 };
  check('final: starts on schedule without a qualifier opening it', autoStarted === 'running', `status ${autoStarted} 3.5s after start_at (scheduler runs every 1s)`);
  check('final: is not pushed to another day while qualifiers are waiting', movedTo === dueAt || autoStarted === 'running', result.finalAutoStart);
  await probeGate('at start time');

  const balancesBefore = new Map(field.map((e) => [e.id, userRow(e.id).balance]));
  const probes = [];
  const probed = new Set();
  const fl = await playEvent(FINAL, qualified, { mode: 'duel', redue: true, deadlineMs: Math.min(DEADLINE_MS, qualified.length < 2 ? 25_000 : 150_000), onTick: async (ctx) => {
    // A qualifier who has already busted from the final tries to get back in.
    if (row(FINAL).status !== 'running') return;
    for (const q of qualified) {
      const seenAt = ctx.lastSeenAt.get(q.id);
      if (probed.has(q.id) || !seenAt || Date.now() - seenAt < 4000) continue;
      probed.add(q.id);
      const play = short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: q.token }));
      const reg = short(await srv.post(`/api/tournaments/${FINAL}/register`, { token: q.token }));
      probes.push({ id: q.id, play, reg, finalStatus: row(FINAL).status });
    }
  } });
  const ftx = txOf(FINAL);
  const detail = (await srv.get(`/api/tournaments/${FINAL}`)).data;
  const published = Number(detail?.prizePool);
  const finalPrizes = sumBy(ftx.filter((x) => PRIZE_KINDS.includes(x.kind)), (x) => x.amount);
  const carriedOk = [], carriedBad = [];
  for (const q of quals) {
    const seen = fl.firstSeen.get(q.user_id);
    (seen && seen.chips === q.stack ? carriedOk : carriedBad).push({ id: q.user_id, qualified: q.stack, seated: seen?.chips ?? null, hand: seen?.handNo ?? null });
  }
  const paidUsers = [...new Set(ftx.filter((x) => PRIZE_KINDS.includes(x.kind) && x.amount > 0).map((x) => x.user_id))];
  result.final = { status: fl.status, hands: fl.hands, seconds: fl.seconds, aliveTrace: fl.aliveTrace, published, gtd: fin.gtd,
    prizes: finalPrizes, ledger: ftx.map((x) => `${x.user_id}:${x.kind}:${x.amount}${x.currency}`), carriedOk: carriedOk.length, carriedBad,
    reentryProbes: probes, errors: fl.errors, playResponses: fl.playResponses, day1Collected: result.day1.collected };
  if (fl.stuckRoom) result.final.stuckRoom = fl.stuckRoom;
  check('final: every qualifier got a seat', fl.playResponses.every((p) => p.status === 200), fl.playResponses);
  check('final: qualifiers sit down with their carried stacks', carriedBad.length === 0, carriedBad);
  check('final: completed', fl.status === 'completed', `status ${fl.status} after ${fl.seconds}s, field unchanged for the last ${fl.stalledSeconds}s, alive trace ${fl.aliveTrace.join('>')}`);
  check('final: pays exactly its published pool', fl.status === 'completed' && finalPrizes === published, `prizes ${finalPrizes} vs published ${published}`);
  check('final: published pool is not below the Day 1 buy-ins collected', published >= result.day1.collected - players * day1.fee,
    `published ${published}, Day 1 prize money collected ${result.day1.collected - players * day1.fee}`);
  check('final: only qualifiers were paid', paidUsers.every((id) => qualIds.has(id)), paidUsers);
  // users.balance is in cents and Play Money prizes are whole chips, so a prize of N chips adds N * 100.
  const credited = ftx.filter((x) => PRIZE_KINDS.includes(x.kind) && x.amount > 0).map((x) => ({ user: x.user_id, prize: x.amount, currency: x.currency,
    walletGain: userRow(x.user_id).balance - balancesBefore.get(x.user_id) }));
  result.final.credited = credited;
  check('final: prizes are Play Money ledger entries', credited.every((c) => c.currency === 'PLAY'), credited);
  check('final: each prize reaches the wallet at full value', credited.every((c) => c.walletGain === c.prize * 100), credited);
  check('final: a busted qualifier was probed for re-entry', probes.length > 0, 'no qualifier busted while the final was still running');
  for (const p of probes) {
    check(`final: busted qualifier ${p.id} cannot play again`, p.play.status !== 200, p.play);
    check(`final: busted qualifier ${p.id} cannot register again`, p.reg.status !== 200, p.reg);
  }
  // After the final has finished nobody gets back in either.
  const after = [];
  for (const acct of [qualified[0], qualified.at(-1), busted[0], outsider].filter(Boolean)) {
    after.push({ id: acct.id, play: short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: acct.token })),
      reg: short(await srv.post(`/api/tournaments/${FINAL}/register`, { token: acct.token })) });
  }
  result.final.afterFinish = after;
  // The champion may still open the table they won at (a 200 that hands back their own seat and
  // creates no entry); that is not getting back in.
  const championId = db.prepare("SELECT user_id FROM transactions WHERE tournament_id=? AND kind='tourney_win' AND amount>0 ORDER BY id DESC LIMIT 1").get(FINAL)?.user_id;
  const entriesAfter = db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id=? AND kind='tourney_buyin'").get(FINAL).n;
  result.final.championId = championId ?? null;
  check('final: nobody can play or register once it has finished',
    after.every((a) => a.reg.status !== 200 && (a.play.status !== 200 || a.id === championId)) && entriesAfter === 0, { after, championId, entriesAfter });
  const nonQualGain = busted.filter((e) => userRow(e.id).balance > balancesBefore.get(e.id)).map((e) => e.id);
  check('final: no non-qualifier balance grew', nonQualGain.length === 0, nonQualGain);
  check('final: no socket errors', fl.errors.length === 0, fl.errors.join(' | '));
  result.gate = gate;
  // A finished house event comes back the next day. Do the old qualifiers still get in?
  let recurred = false;
  for (let i = 0; i < 50 && !recurred && fl.status === 'completed'; i++) { await sleep(500); recurred = row(FINAL).status === 'registering'; }
  result.final.recurredWithin25s = recurred;
  if (recurred) {
    const champion = qualified.find((q) => paidUsers.includes(q.id)) || qualified[0];
    let play;
    for (let i = 0; i < 20; i++) {
      makeDue(FINAL);
      play = short(await srv.post(`/api/tournaments/${FINAL}/play`, { token: champion.token }));
      if (play.status === 200) break;
      await sleep(50);
    }
    result.final.replay = { id: champion.id, play, status: row(FINAL).status, prizePool: Number((await srv.get(`/api/tournaments/${FINAL}`)).data?.prizePool) };
    check('final: a finished final cannot be reopened by its old qualifiers', play.status !== 200, result.final.replay);
    if (play.status === 200) {
      // Play the reopened final out: does the same guarantee get paid a second time?
      const again = await playEvent(FINAL, qualified, { mode: 'duel', deadlineMs: 120_000 });
      const total = sumBy(txOf(FINAL).filter((x) => PRIZE_KINDS.includes(x.kind)), (x) => x.amount);
      result.final.replay.playedOut = { status: again.status, hands: again.hands, seconds: again.seconds, prizesFirstRun: finalPrizes, prizesBothRuns: total, errors: again.errors };
      check('final: a replayed final pays no second prize pool', total === finalPrizes, result.final.replay.playedOut);
    }
  }
  // Qualifier rows are what admits a player to the final; note whether finishing it consumed them.
  result.final.qualifierRowsAfterFinal = db.prepare('SELECT COUNT(*) n FROM tournament_phase_qualifiers WHERE phase_group=?').get(day1.phase_group).n;
}

/* ---------------------------- Multi-seat satellite ---------------------------- */
async function multiseat() {
  const SAT = 'gg-multi-seat-sat';
  const sat = row(SAT), TARGET = sat.target_tournament_id, targetBefore = row(TARGET);
  const field = await makeAccounts('ms', players);
  const ticketsBefore = new Map(field.map((e) => [e.id, userRow(e.id).tickets]));
  await registerAll(SAT, field);
  const pool = Math.max(sat.gtd, players * sat.buyin);
  const seats = Math.floor(pool / sat.target_buyin);
  const leftover = pool - seats * sat.target_buyin;
  makeDue(SAT);
  const run = await playEvent(SAT, field);
  const tx = txOf(SAT);
  const ticketRows = tx.filter((x) => x.currency === 'TICKET' && x.kind === 'satellite_win');
  const cashRows = tx.filter((x) => PRIZE_KINDS.includes(x.kind) && x.amount > 0);
  const winners = [...new Set(ticketRows.map((x) => x.user_id))];
  const receipts = db.prepare("SELECT name FROM sqlite_master WHERE name='satellite_target_receipts'").get()
    ? db.prepare('SELECT user_id, status, entry_id, detail FROM satellite_target_receipts WHERE source_tournament_id=?').all(SAT) : [];
  const targetRegs = db.prepare('SELECT user_id, entry_id FROM tourney_regs WHERE tournament_id=?').all(TARGET);
  const targetNow = row(TARGET);
  const detail = (await srv.get(`/api/tournaments/${SAT}`)).data;
  result.satellite = { status: run.status, hands: run.hands, seconds: run.seconds, aliveTrace: run.aliveTrace, pool, publishedPool: Number(detail?.prizePool),
    targetBuyin: sat.target_buyin, expectedSeats: seats, expectedLeftover: leftover, ticketCredits: ticketRows.length, winners,
    cash: cashRows.map((x) => ({ user: x.user_id, kind: x.kind, amount: x.amount, currency: x.currency })),
    receipts, targetRegs, targetEntrants: { before: targetBefore.entrants, now: targetNow.entrants },
    ledgerByKind: Object.fromEntries(Object.entries(Object.groupBy(tx, (x) => `${x.kind}/${x.currency}`)).map(([k, v]) => [k, sumBy(v, (x) => x.amount)])),
    publishedPayouts: detail?.payouts, errors: run.errors };
  if (run.stuckRoom) result.satellite.stuckRoom = run.stuckRoom;
  check('satellite: completed', run.status === 'completed', `status ${run.status} after ${run.seconds}s, field unchanged for the last ${run.stalledSeconds}s, alive trace ${run.aliveTrace.join('>')}`);
  if (run.status !== 'completed') return;
  check('satellite: published pool matches guarantee/collected', Number(detail?.prizePool) === pool, `published ${detail?.prizePool} vs ${pool}`);
  check(`satellite: awards floor(pool/target) = ${seats} seats`, ticketRows.length === seats, `ticket credits ${ticketRows.length}, expected ${seats}`);
  check('satellite: one seat per winner', winners.length === ticketRows.length, { winners, credits: ticketRows.length });
  check('satellite: ends when players left = seats (never below)', Math.min(...run.aliveTrace.concat(players)) >= Math.min(seats, players) || winners.length === seats,
    `alive trace ${run.aliveTrace.join('>')}, seats ${seats}`);
  const cashTotal = sumBy(cashRows, (x) => x.amount);
  check(`satellite: leftover ${leftover} is paid to the next place`, cashTotal === leftover, `cash paid ${cashTotal}, expected ${leftover}`);
  check('satellite: nobody holds both a seat and cash', cashRows.every((x) => !winners.includes(x.user_id)), cashRows.filter((x) => winners.includes(x.user_id)));
  check('satellite: pool fully distributed (seats x target + cash = pool)', ticketRows.length * sat.target_buyin + cashTotal === pool,
    `${ticketRows.length} x ${sat.target_buyin} + ${cashTotal} vs pool ${pool}`);

  // Each seat winner is in the target event exactly once.
  const satRegs = targetRegs.filter((r) => String(r.entry_id).startsWith('satellite:'));
  check('target: every seat winner is registered once', winners.every((id) => targetRegs.filter((r) => r.user_id === id).length === 1), { winners, targetRegs });
  check('target: only seat winners hold satellite entries', satRegs.every((r) => winners.includes(r.user_id)) && satRegs.length === winners.length, satRegs);
  check('target: entrant count grew by the seats', targetNow.entrants - targetBefore.entrants === winners.length, `${targetBefore.entrants} -> ${targetNow.entrants}`);
  check('target: every receipt says registered', receipts.length === winners.length && receipts.every((r) => r.status === 'registered'), receipts);

  // A satellite entry cannot be turned back into chips, and cannot be doubled.
  const probes = [];
  for (const id of winners) {
    const acct = field.find((e) => e.id === id);
    const before = userRow(id);
    const unreg = short(await srv.post(`/api/tournaments/${TARGET}/unregister`, { token: acct.token }));
    const again = short(await srv.post(`/api/tournaments/${TARGET}/register`, { token: acct.token }));
    const after = userRow(id);
    probes.push({ id, unreg, again, balance: [before.balance, after.balance], tickets: [before.tickets, after.tickets] });
    check(`target: winner ${id} cannot unregister for cash`, unreg.status !== 200 && after.balance === before.balance, { unreg, before, after });
    check(`target: winner ${id} cannot register a second time`, again.status !== 200 && after.balance === before.balance, again);
    check(`target: winner ${id} is still registered`, !!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(TARGET, id));
  }
  result.satellite.unregisterProbes = probes;
  // A non-winner buys the target with cash at full price (control), and can unregister it.
  const loser = field.find((e) => !winners.includes(e.id));
  if (loser) {
    const before = userRow(loser.id).balance;
    const reg = short(await srv.post(`/api/tournaments/${TARGET}/register`, { token: loser.token }));
    const paid = (before - userRow(loser.id).balance) / 100;
    result.satellite.control = { reg, paid, price: targetBefore.buyin + targetBefore.fee };
    check('target (control): a non-winner pays the full price', reg.status === 200 && paid === targetBefore.buyin + targetBefore.fee, result.satellite.control);
  }
  const tickets = ticketAudit(field, ticketsBefore);
  result.satellite.tickets = tickets;
  check('tickets: wallet and TICKET ledger agree', tickets.every((t) => t.agrees), tickets.filter((t) => !t.agrees));
  check('tickets: each seat ticket was spent on the target once', winners.every((id) => db.prepare(
    "SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='satellite_target_redeem' AND currency='TICKET' AND amount=-1").get(id).n === 1));
  check('satellite: no socket errors', run.errors.length === 0, run.errors.join(' | '));
}

/* ---------------------------- Step 1 AoF shootout ----------------------------- */
async function step1() {
  const EV = 'gg-step1-aof-shootout';
  const ev = row(EV);
  const field = await makeAccounts('s1', players);
  const ticketsBefore = new Map(field.map((e) => [e.id, userRow(e.id).tickets]));
  await registerAll(EV, field);
  const pool = Math.max(ev.gtd, players * ev.buyin);
  const expected = Math.floor(pool / ev.target_buyin);
  const startTables = Math.ceil(players / ev.seats_per_table);
  makeDue(EV);
  const run = await playEvent(EV, field);
  const tx = txOf(EV);
  const ticketRows = tx.filter((x) => x.currency === 'TICKET' && x.kind === 'satellite_win');
  const cashRows = tx.filter((x) => PRIZE_KINDS.includes(x.kind) && x.amount > 0);
  const winners = [...new Set(ticketRows.map((x) => x.user_id))];
  const detail = (await srv.get(`/api/tournaments/${EV}`)).data;
  const firstTables = new Map();
  for (const [id, seen] of run.firstSeen) firstTables.set(id, seen.tableId);
  const winnerTables = winners.map((id) => firstTables.get(id));
  result.step1 = { status: run.status, hands: run.hands, seconds: run.seconds, aliveTrace: run.aliveTrace, pool, publishedPool: Number(detail?.prizePool),
    expectedTickets: expected, startTables, ticketCredits: ticketRows.length, winners, winnerStartTables: winnerTables, tableMoves: run.moves,
    cash: cashRows.map((x) => ({ user: x.user_id, kind: x.kind, amount: x.amount })), target: { id: ev.target_tournament_id, label: ev.ticket },
    publishedPayouts: detail?.payouts, errors: run.errors };
  if (run.stuckRoom) result.step1.stuckRoom = run.stuckRoom;
  check('step1: completed', run.status === 'completed', `status ${run.status} after ${run.seconds}s, field unchanged for the last ${run.stalledSeconds}s, alive trace ${run.aliveTrace.join('>')}`);
  if (run.status !== 'completed') return;
  check(`step1: ${expected} tickets for ${players} players (one per ${ev.seats_per_table}-seat table)`, ticketRows.length === expected, `ticket credits ${ticketRows.length}`);
  check('step1: one ticket per winner', winners.length === ticketRows.length, winners);
  check('step1: one winner per starting table', new Set(winnerTables).size === winners.length && winners.length === startTables,
    { winnerStartTables: winnerTables, startTables, tableMoves: run.moves });
  check('step1: pool fully distributed', ticketRows.length * ev.target_buyin + sumBy(cashRows, (x) => x.amount) === pool,
    `${ticketRows.length} x ${ev.target_buyin} + cash ${sumBy(cashRows, (x) => x.amount)} vs pool ${pool}`);
  const tickets = ticketAudit(field, ticketsBefore);
  result.step1.tickets = tickets;
  check('tickets: wallet and TICKET ledger agree', tickets.every((t) => t.agrees), tickets.filter((t) => !t.agrees));
  // Is the ticket usable? It needs an event to spend it on.
  const stepTargets = db.prepare("SELECT id, name, buyin, fee, status FROM tournaments WHERE id != ? AND (id = ? OR name = ? OR lower(name) LIKE '%step 2%')")
    .all(EV, ev.ticket || '', ev.ticket || '');
  result.step1.ticketTargets = stepTargets;
  check('step1: the ticket names an event it can be spent on', !!ev.target_tournament_id || stepTargets.length > 0,
    `ticket "${ev.ticket}", target_tournament_id ${JSON.stringify(ev.target_tournament_id)}, matching events ${stepTargets.length}`);
  // A ticket holder with no chips tries to enter an event priced at the ticket's value.
  const holder = field.find((e) => winners.includes(e.id));
  if (holder) {
    const priced = db.prepare("SELECT id, buyin, fee FROM tournaments WHERE status='registering' AND enabled=1 AND play_money=1 AND phase_type='' AND id != ? ORDER BY ABS(buyin - ?) LIMIT 1").get(EV, ev.target_buyin);
    db.prepare('UPDATE users SET balance=0 WHERE id=?').run(holder.id);
    const reg = short(await srv.post(`/api/tournaments/${priced.id}/register`, { token: holder.token }));
    result.step1.ticketSpend = { event: priced.id, price: priced.buyin + priced.fee, tickets: userRow(holder.id).tickets, reg };
    check('tickets: a ticket pays a buy-in', reg.status === 200, result.step1.ticketSpend);
  }
  check('step1: no socket errors', run.errors.length === 0, run.errors.join(' | '));
}

try {
  if (scenario === 'weekender') await weekender();
  else if (scenario === 'multiseat') await multiseat();
  else await step1();
  const negative = db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0 OR tickets < 0').get().n;
  check('no account ended below zero', negative === 0, `${negative} account(s)`);
} catch (err) {
  findings.push('audit aborted: ' + (err.stack || err.message));
} finally {
  await Promise.all(sockets.map(closeOnce));
  db.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
}
result.checks = { passed: checks.filter((c) => c.ok).length, failed: checks.filter((c) => !c.ok).length };
result.passed = checks.filter((c) => c.ok).map((c) => c.name);
result.findings = findings;
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(result, null, 1));
console.log(JSON.stringify(result));
process.exit(findings.length ? 1 : 0);
