// SPDX-License-Identifier: AGPL-3.0-only
// Entry and reload flows of the seeded GG-curve events, driven on an isolated real server:
// rebuy / add-on (Phoenix), re-entry and its cap (Daily, Bounty Hunters, Ocean KO), N-Stack
// reserves, the ITM / timed late-registration close, the unregister cutoff, early-bird chips
// and the four-table limit. Each scenario reconciles the wallet ledger and the chips in play.
//
//   node research/tournament-audit/gg-entry-flows.mjs <scenario>
//   scenarios: misc | phoenix | phoenix-hu | reentry-daily | reentry-pko | reentry-ocean | nstack-deploy | nstack-bust
//
// Exit code 0: every check passed. 1: at least one check failed (see "failed").
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

const scenario = process.argv[2];
const FUNDS = 100_000; // Play Money chips per test account
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const checks = [], serverErrors = [], players = [], tables = new Map();
const facts = {};
let srv, db, onState = null;

const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, ...(detail !== undefined ? { detail } : {}) }); return !!pass; };
const live = st => !!st && !['idle', 'ended'].includes(st.street);
const cur = p => tables.get(p.tableId)?.players.find(x => x.id === p.id) || null;
const mine = p => p.state?.players.find(x => x.id === p.id) || null;
const bal = p => db.prepare('SELECT balance FROM users WHERE id=?').get(p.id).balance / 100;
const row = id => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
const api = id => '/api/tournaments/' + id;
const msg = r => (typeof r.data === 'object' ? r.data?.error : String(r.data)) || '';
async function until(fn, ms, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return false;
}

async function boot() {
  srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
    NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
  srv.child.stderr.on('data', d => serverErrors.push(String(d).trim().slice(0, 300)));
  db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
  db.exec('PRAGMA busy_timeout = 5000');
}

async function mkPlayer() {
  const i = players.length;
  const r = await srv.post('/api/auth/register', { body: { login: `ggentry_${i}`, nick: `Entry${i}`, password: 'fixture-password-11' } });
  if (r.status !== 200) throw new Error('account: ' + JSON.stringify(r.data));
  db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS * 100, r.data.user.id);
  const p = { i, id: r.data.user.id, token: r.data.token, policy: 'fold', tableId: null, state: null, acted: new Set(), errors: [], entries: 0 };
  players.push(p);
  return p;
}

async function enter(p, event) {
  const before = bal(p);
  const r = await srv.post(api(event) + '/register', { token: p.token });
  if (r.status === 200) p.entries += 1;
  return { ...r, charged: before - bal(p) };
}

async function attach(p) {
  p.sock = srv.socket(p.token);
  await p.sock.opened;
  p.sock.ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.type === 'error') { p.errors.push(m.error); return; }
    if (m.type === 'table_move') { p.tableId = m.tableId; p.sock.send({ type: 'join_table', tableId: m.tableId }); return; }
    const st = m.state;
    if (m.type !== 'state' || !st?.tournament) return;
    tables.set(st.id, st);
    if (st.id !== p.tableId) return;
    p.state = st;
    onState?.(p, st);
    const key = [st.id, st.handNo, st.turnNo].join(':');
    if (st.actor !== p.id || p.acted.has(key) || p.policy === 'hold') return;
    p.acted.add(key);
    const top = Math.max(...st.players.map(x => x.bet || 0));
    const action = p.policy === 'allin' ? 'allin' : top > (mine(p)?.bet || 0) ? 'fold' : 'check';
    p.sock.send({ type: 'action', action, tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
  });
}

async function play(p, event) {
  let r;
  for (let attempt = 0; attempt < 40; attempt++) {
    r = await srv.post(api(event) + '/play', { token: p.token });
    if (r.status === 200) break;
    await sleep(250);
  }
  if (r.status !== 200) throw new Error(`play ${p.i}: ${r.status} ${JSON.stringify(r.data)}`);
  p.tableId = r.data.tableId;
  p.sock.send({ type: 'join_table', tableId: p.tableId });
  return r;
}

/** Register `n` funded accounts, apply the run's schedule to the isolated row, seat everyone. */
async function field(event, n, tweak) {
  await boot();
  const P = [];
  for (let i = 0; i < n; i++) {
    const p = await mkPlayer();
    const r = await enter(p, event);
    if (r.status !== 200) throw new Error(`entry ${i}: ${r.status} ${JSON.stringify(r.data)}`);
    P.push(p);
  }
  const t = row(event);
  check('first entry costs buy-in + fee', P.every(p => bal(p) === FUNDS - t.buyin - t.fee), { each: t.buyin + t.fee });
  const set = tweak(t);
  const cols = Object.keys(set);
  db.prepare(`UPDATE tournaments SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => set[c]), event);
  for (const p of P) { await attach(p); await play(p, event); }
  return P;
}

async function settle(event, ms = 150_000) {
  const completed = await until(() => row(event).status === 'completed', ms, 250);
  await until(() => [...tables.values()].some(st => st.tournament?.winner), 4000);
  const last = [...tables.values()].find(st => st.tournament?.winner);
  const winner = last?.tournament.winner || null;
  const tx = db.prepare('SELECT user_id, kind, amount, currency, reference FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  const byKind = {};
  for (const x of tx) byKind[x.kind] = (byKind[x.kind] || 0) + x.amount;
  const sum = kinds => tx.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + x.amount, 0);
  const detail = (await srv.get(api(event))).data;
  const t = row(event);
  const out = { completed, winner: winner?.id ?? null, winnerStack: last?.players.find(x => x.id === winner?.id)?.stack ?? null,
    pool: Number(detail?.prizePool), prizes: sum(PRIZE_KINDS), bounties: sum(BOUNTY_KINDS), bountyRows: tx.filter(x => BOUNTY_KINDS.includes(x.kind)).length,
    entrants: t.entrants, extraPool: t.extra_prize_pool, buyinRows: tx.filter(x => x.kind === 'tourney_buyin').length, byKind };
  check('event completed', completed, { status: t.status });
  if (!completed) {
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    const room = saved ? JSON.parse(saved) : null;
    out.stuck = room && { finished: room.finished, flights: room.flights?.map(f => f.players.map(q => [q.id, q.stack, q.pendingChips, q.reserveStacks])) };
  }
  check('no non-Play-Money ledger rows', tx.every(x => x.amount === 0 || ['PLAY', 'TICKET'].includes(x.currency)));
  check('no negative balances', db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n === 0);
  if (completed) check('placement prizes equal the published pool', out.prizes === out.pool, { prizes: out.prizes, pool: out.pool });
  return out;
}

// ---- Phoenix: rebuy period, add-on break, charges, pool growth, mid-hand rebuy ----
async function phoenix() {
  const event = 'gg-phoenix-rebuy';
  let breakStart = 0;
  const P = await field(event, 6, () => {
    const start = Date.now();
    breakStart = Math.ceil((start + 125_000) / 60_000) * 60_000; // first minute boundary past the rebuy period
    return { start_at: new Date(start - 5000).toISOString(), late_reg: 0, gtd: 0, blind_speed: 1, rebuy_until_level: 2,
      break_sync_min: new Date(breakStart).getUTCMinutes(), break_len_min: 1 };
  });
  const t = row(event);
  const level = () => Math.max(0, ...[...tables.values()].map(st => st.tournament?.level || 0));
  let rebuys = 0, addons = 0;
  await until(() => P.every(p => cur(p)), 5000);

  // At the starting stack (blinds posted at most): allowed, charged rebuy_cost, pool +rebuy_cost.
  const low = [...P].sort((a, b) => cur(a).stack - cur(b).stack)[0];
  const b0 = bal(low), stackBefore = cur(low).stack + (cur(low).totalBet || 0);
  const r1 = await srv.post(api(event) + '/rebuy', { token: low.token });
  if (r1.status === 200) rebuys += 1;
  check('rebuy accepted at or below the starting stack', r1.status === 200 && r1.data.rebuysUsed === 1, { status: r1.status, stackBefore, error: msg(r1) });
  check('rebuy charges exactly rebuy_cost', b0 - bal(low) === t.rebuy_cost, { charged: b0 - bal(low), rebuy_cost: t.rebuy_cost });
  check('rebuy adds rebuy_cost to the pool', row(event).extra_prize_pool === t.rebuy_cost && r1.data.prizePool === 6 * t.buyin + t.rebuy_cost,
    { extra: row(event).extra_prize_pool, prizePool: r1.data.prizePool });
  const r2 = await srv.post(api(event) + '/rebuy', { token: low.token });
  check('rebuy refused above the starting stack', r2.status === 409 && b0 - bal(low) === t.rebuy_cost, { status: r2.status, error: msg(r2) });
  const a0 = await srv.post(api(event) + '/addon', { token: P[1].token });
  check('add-on refused outside the add-on break', a0.status === 409 && bal(P[1]) === FUNDS - t.buyin - t.fee, { status: a0.status, error: msg(a0) });

  // Rebuy period: everyone shoves. Entry2/Entry3 rebuy while all-in in a live hand; Entry0/Entry1 after busting.
  const midHand = [], busy = new Set();
  onState = (p, st) => {
    const me = mine(p);
    if (!me || (st.tournament.level || 1) > t.rebuy_until_level || busy.has(p.id)) return;
    const liveAllIn = live(st) && me.allIn && me.stack === 0 && (p.i === 2 || p.i === 3) && midHand.filter(x => x.status === 200).length < 3;
    const busted = !live(st) && me.stack === 0 && (p.i === 0 || p.i === 1);
    if (!liveAllIn && !busted) return;
    busy.add(p.id);
    const handNo = st.handNo, before = bal(p);
    srv.post(api(event) + '/rebuy', { token: p.token }).then(r => {
      if (r.status === 200) rebuys += 1;
      if (liveAllIn) midHand.push({ player: p.i, handNo, status: r.status, error: msg(r), charged: before - bal(p), stackAfterCall: r.data?.stack });
      else (facts.bustRebuys ||= []).push({ player: p.i, handNo, status: r.status, error: msg(r) });
      // one decision per hand
      until(() => (tables.get(p.tableId)?.handNo || 0) > handNo, 60_000).then(() => busy.delete(p.id));
    });
  };
  for (const p of P) p.policy = 'allin';
  await until(() => level() > t.rebuy_until_level, 150_000);
  onState = null;
  for (const p of P) p.policy = 'fold'; // hold the field for the add-on break
  // A mid-hand rebuy must survive the hand: the buyer is still seated with the bought chips.
  for (const m of midHand.filter(x => x.status === 200)) {
    const p = P[m.player];
    m.seatedAfter = !!cur(p);
  }
  facts.midHandRebuys = midHand;
  facts.levelAtClose = level();
  const seated = () => P.filter(p => cur(p));
  const probe = seated()[0];
  const before = probe && bal(probe);
  const late1 = probe && await srv.post(api(event) + '/rebuy', { token: probe.token });
  await sleep(1500);
  const late2 = probe && await srv.post(api(event) + '/rebuy', { token: probe.token });
  if (late1?.status === 200) rebuys += 1;
  if (late2?.status === 200) rebuys += 1;
  check('rebuy refused after the rebuy period', late1?.status === 409 && late2?.status === 409 && bal(probe) === before,
    { first: [late1?.status, msg(late1 || {})], second: [late2?.status, msg(late2 || {})], level: level() });

  // Add-on break (synchronized break, moved to this run's minute).
  await until(() => Date.now() > breakStart + 2500, 200_000, 250);
  facts.addon = [];
  for (const p of seated()) {
    const b = bal(p), poolBefore = row(event).extra_prize_pool, stack = cur(p).stack;
    const a1 = await srv.post(api(event) + '/addon', { token: p.token });
    if (a1.status === 200) addons += 1;
    const a2 = await srv.post(api(event) + '/addon', { token: p.token });
    if (a2.status === 200) addons += 1;
    facts.addon.push({ player: p.i, first: a1.status, error: msg(a1), charged: b - bal(p), poolAdded: row(event).extra_prize_pool - poolBefore,
      chips: (a1.data?.stack ?? 0) - stack, second: a2.status, secondError: msg(a2) });
  }
  check('add-on accepted during the add-on break', facts.addon.length > 0 && facts.addon.every(a => a.first === 200), facts.addon.map(a => [a.player, a.first, a.error]));
  check('add-on charges addon_cost + addon_fee, pool grows by addon_cost only',
    facts.addon.every(a => a.charged === t.addon_cost + t.addon_fee && a.poolAdded === t.addon_cost), { expected: [t.addon_cost + t.addon_fee, t.addon_cost] });
  check('add-on gives addon_chips', facts.addon.every(a => a.chips === t.addon_chips), facts.addon.map(a => a.chips));
  check('second add-on refused', facts.addon.every(a => a.second === 409), facts.addon.map(a => [a.second, a.secondError]));
  await until(() => Date.now() > breakStart + 62_500, 120_000, 250);
  const lateAddon = seated()[0];
  const a3 = lateAddon && await srv.post(api(event) + '/addon', { token: lateAddon.token });
  check('add-on refused after the break', a3?.status === 409 && /break/.test(msg(a3)), { status: a3?.status, error: msg(a3 || {}) });

  for (const p of P) p.policy = 'allin';
  const end = await settle(event);
  const issued = 6 * t.starting_stack + rebuys * t.rebuy_chips + addons * t.addon_chips;
  check('ledger debits match entries, rebuys and add-ons',
    end.byKind.tourney_buyin === -6 * (t.buyin + t.fee) && (end.byKind.tourney_rebuy || 0) === -rebuys * t.rebuy_cost
    && (end.byKind.tourney_addon || 0) === -addons * (t.addon_cost + t.addon_fee), end.byKind);
  check('pool equals buy-ins + rebuy_cost per rebuy + addon_cost per add-on', end.pool === 6 * t.buyin + rebuys * t.rebuy_cost + addons * t.addon_cost,
    { pool: end.pool, rebuys, addons });
  check('winner holds every chip issued', end.winnerStack === issued, { winnerStack: end.winnerStack, issued });
  return { ...end, rebuys, addons, issued };
}

// ---- Phoenix heads-up: a rebuy bought during the all-in hand must survive losing that hand ----
async function phoenixHeadsUp() {
  const event = 'gg-phoenix-rebuy';
  const P = await field(event, 2, () => ({ start_at: new Date(Date.now() - 5000).toISOString(), late_reg: 0, gtd: 0 }));
  const t = row(event);
  let rebuys = 0, stop = false;
  // The buyer may be dealt the next hand and lose it within one poll of the check below, which
  // then finds a finished event. Seeing them hold chips in a later hand is the proof either way.
  let decisiveHand = null, playedOn = false;
  const log = [], busy = new Set();
  onState = (p, st) => {
    const me = mine(p);
    if (p.i === 0 && me && decisiveHand !== null && st.handNo > decisiveHand && (me.stack || 0) + (me.totalBet || 0) > 0) playedOn = true;
    if (!me || stop || busy.has(p.id)) return;
    const liveAllIn = p.i === 0 && live(st) && me.allIn && me.stack === 0;
    const busted = p.i === 1 && !live(st) && me.stack === 0;
    if (!liveAllIn && !busted) return;
    busy.add(p.id);
    const handNo = st.handNo;
    srv.post(api(event) + '/rebuy', { token: p.token }).then(async r => {
      if (r.status === 200) rebuys += 1;
      const entry = { player: p.i, kind: liveAllIn ? 'during-hand' : 'after-bust', handNo, status: r.status, error: msg(r) };
      log.push(entry);
      if (liveAllIn && r.status === 200) {
        await until(() => !live(tables.get(p.tableId)) || (tables.get(p.tableId)?.handNo || 0) > handNo, 20_000, 50);
        const after = cur(p);
        entry.lostHand = !!after && after.stack === 0 && (tables.get(p.tableId)?.handNo || 0) === handNo;
        if (entry.lostHand) { decisiveHand = handNo; stop = true; } // decisive case reached: no further rebuys by anyone
      }
      await until(() => (tables.get(p.tableId)?.handNo || 0) > handNo || row(event).status === 'completed', 60_000);
      busy.delete(p.id);
    });
  };
  for (const p of P) p.policy = 'allin';
  await until(() => stop || row(event).status === 'completed', 150_000, 250);
  // Give the engine the reload window to deal the next hand (or wrongly end the event).
  await until(() => row(event).status === 'completed' || (cur(P[0])?.stack || 0) > 0, 45_000, 250);
  const decisive = log.find(x => x.lostHand);
  facts.rebuyLog = log;
  if (decisive) {
    facts.afterLosingWithPaidRebuy = { status: row(event).status, buyerSeated: !!cur(P[0]), buyerStack: cur(P[0])?.stack ?? null, playedOn };
    check('rebuy bought during the losing hand keeps the buyer in the event',
      playedOn || (row(event).status === 'running' && (cur(P[0])?.stack || 0) + (cur(P[0])?.totalBet || 0) > 0), facts.afterLosingWithPaidRebuy);
  } else facts.inconclusive = 'the buyer never lost a hand with a paid rebuy pending';
  onState = null;
  const end = await settle(event);
  const issued = 2 * t.starting_stack + rebuys * t.rebuy_chips;
  check('winner holds every chip issued', end.winnerStack === issued, { winnerStack: end.winnerStack, issued, rebuys });
  check('pool equals buy-ins + rebuys', end.pool === 2 * t.buyin + rebuys * t.rebuy_cost, { pool: end.pool, rebuys });
  return { ...end, rebuys, issued };
}

// ---- Re-entry: charge, entrants, pool, fresh stack, cap, seated refusal, late-registration close ----
// Four accounts shove every hand and re-enter; four fold, so the field stays out of the money
// (which closes late registration) until the cap or the timed close has been observed.
async function reentry(event, { closeAfterS = 0, unlimitedStopAt = 8 } = {}) {
  let lateEnd = 0;
  const P = await field(event, 8, t => {
    const startMs = closeAfterS ? Date.now() - (t.late_reg * 60 - closeAfterS) * 1000 : Date.now() - 5000;
    lateEnd = startMs + t.late_reg * 60_000;
    return { start_at: new Date(startMs).toISOString(), gtd: 0 };
  });
  const t = row(event);
  const cap = t.reentry_max, price = t.buyin + t.fee;
  const prizeShare = ['BOUNTY', 'MYSTERY'].includes(t.mode) ? t.buyin - t.bounty : t.buyin;
  const view = async () => {
    const d = (await srv.get(api(event))).data;
    return { pool: d.prizePool, playersLeft: d.playersLeft, placesPaid: d.placesPaid,
      itm: d.playersLeft > 0 && d.placesPaid > 0 && d.playersLeft <= d.placesPaid };
  };
  facts.earlyBirdFlags = db.prepare('SELECT COUNT(*) n FROM tournament_reentries WHERE tournament_id=? AND early_bird=1').get(event).n;
  await until(() => P.every(p => cur(p)), 5000);
  facts.startStacks = P.map(p => cur(p).stack + (cur(p).totalBet || 0));
  const seatedTry = await enter(P[0], event);
  check('seated player cannot re-enter', seatedTry.status === 400 && seatedTry.charged === 0, { status: seatedTry.status, error: msg(seatedTry) });

  const reentries = [], refusals = [], timeline = [], itmProbes = [];
  let phase = 'reenter', reDone = 0;
  const gamblers = P.slice(0, 4), prober = closeAfterS ? P[3] : null;
  for (const p of gamblers) p.policy = 'allin';
  const deadline = Date.now() + 200_000;
  while (row(event).status === 'running' && Date.now() < deadline) {
    await sleep(150);
    const d = await view();
    const closedAt = row(event).registration_closed_at || 0;
    const key = [d.playersLeft, d.placesPaid, closedAt ? 1 : 0, phase].join('/');
    if (timeline.at(-1) !== key) timeline.push(key);
    const out = P.filter(p => !cur(p) && !p.capped);
    if (phase === 'reenter') {
      for (const p of out) {
        if (p === prober) continue;
        const entrantsBefore = row(event).entrants, before = await view();
        const r = await enter(p, event);
        if (r.status !== 200) {
          p.capped = true;
          refusals.push({ player: p.i, entries: p.entries, status: r.status, error: msg(r), charged: r.charged, itm: before.itm });
          continue;
        }
        reDone += 1;
        await play(p, event);
        await until(() => cur(p), 4000, 50);
        const fresh = cur(p);
        reentries.push({ player: p.i, entry: p.entries, charged: r.charged, reentry: r.data.reentry, entrantsAdded: row(event).entrants - entrantsBefore,
          poolAdded: (await view()).pool - before.pool, freshStack: fresh ? fresh.stack + (fresh.totalBet || 0) : null, acceptedInTheMoney: before.itm });
      }
      if (refusals.length || (cap < 0 && reDone >= unlimitedStopAt)) {
        phase = closeAfterS ? 'stall' : 'finish';
        for (const p of P) p.policy = phase === 'stall' ? 'fold' : 'allin';
      }
    } else if (phase === 'stall') {
      if (Date.now() < lateEnd + 1500) continue;
      const who = out.find(p => p === prober) || out[0];
      if (who) {
        const r = await enter(who, event);
        facts.timedClose = { player: who.i, entriesBefore: who.entries - (r.status === 200 ? 1 : 0), status: r.status, error: msg(r), charged: r.charged };
        check('re-entry refused after late registration closes (time)', r.status === 400 && r.charged === 0, facts.timedClose);
        if (r.status === 200) await play(who, event); else who.capped = true;
      } else facts.timedClose = 'no busted player below the cap was available to probe';
      phase = 'finish';
      for (const p of P) p.policy = 'allin';
    } else if (d.itm && out.length && Date.now() < lateEnd && itmProbes.length < 4) {
      // The field is in the money: a busted player below the cap asks to re-enter at once.
      const who = out[0];
      const r = await enter(who, event);
      itmProbes.push({ player: who.i, entries: who.entries, playersLeft: d.playersLeft, placesPaid: d.placesPaid, status: r.status, error: msg(r), charged: r.charged,
        closedBefore: !!closedAt, closedAfter: !!row(event).registration_closed_at });
      if (r.status === 200) await play(who, event); else who.capped = true;
    }
  }
  facts.reentries = reentries; facts.refusals = refusals; facts.timeline = timeline; facts.itmProbes = itmProbes;
  check('re-entry is charged buy-in + fee again', reentries.length > 0 && reentries.every(x => x.charged === price && x.reentry === true), { count: reentries.length, price });
  check('re-entry counts in entrants and pool', reentries.every(x => x.entrantsAdded === 1 && x.poolAdded === prizeShare),
    reentries.filter(x => x.entrantsAdded !== 1 || x.poolAdded !== prizeShare).slice(0, 3));
  check('re-entry gets a fresh starting stack', reentries.every(x => x.freshStack === t.starting_stack), reentries.map(x => x.freshStack));
  if (cap > 0) check(`cap enforced: refused only with ${cap + 1} entries used`, refusals.length > 0 && refusals.every(x => x.entries === cap + 1 && x.charged === 0), refusals);
  check('no re-entry accepted while the field is in the money (G5)',
    !reentries.some(x => x.acceptedInTheMoney) && itmProbes.every(x => x.status !== 200),
    { duringPlay: reentries.filter(x => x.acceptedInTheMoney).length, probes: itmProbes });
  const end = await settle(event);
  const entries = P.reduce((s, p) => s + p.entries, 0);
  check('entrants and buy-in receipts equal accepted entries', end.entrants === entries && end.buyinRows === entries && end.byKind.tourney_buyin === -entries * price,
    { entries, entrants: end.entrants, buyinRows: end.buyinRows, buyins: end.byKind.tourney_buyin });
  check('pool equals entries x prize part', end.pool === entries * prizeShare, { pool: end.pool, entries, prizeShare });
  if (t.bounty_variant === 'pko') check('PKO bounties paid equal the bounty stakes collected', end.bounties === entries * t.bounty, { paid: end.bounties, staked: entries * t.bounty });
  else if (t.bounty) facts.bountyTotals = { paid: end.bounties, staked: entries * t.bounty };
  const refs = db.prepare("SELECT reference, COUNT(*) n FROM transactions WHERE tournament_id=? AND reference IS NOT NULL GROUP BY user_id, reference HAVING n>1").all(event);
  check('ledger references unique per user', refs.length === 0, refs.slice(0, 3));
  facts.knockoutsOfReentered = db.prepare("SELECT COUNT(*) n FROM transactions WHERE tournament_id=? AND kind='bounty' AND reference LIKE '%:entry:%'").get(event).n;
  check('winner holds every chip issued', end.winnerStack === entries * t.starting_stack, { winnerStack: end.winnerStack, issued: entries * t.starting_stack });
  return { ...end, entries, cap };
}

// ---- N-Stack: manual reserves, automatic deployment at late-registration close, bust with reserves ----
async function nstack(bustEarly) {
  const event = 'gg-nstack-3';
  let lateEnd = 0;
  const P = await field(event, 4, t => {
    const startMs = bustEarly ? Date.now() - 5000 : Date.now() - (t.late_reg * 60 - 40) * 1000;
    lateEnd = startMs + t.late_reg * 60_000;
    return { start_at: new Date(startMs).toISOString(), gtd: 0 };
  });
  const t = row(event);
  const issued = 4 * t.n_stacks * t.starting_stack;
  await until(() => P.every(p => cur(p)), 5000);
  facts.startStacks = P.map(p => cur(p).stack + (cur(p).totalBet || 0));
  facts.startReserves = P.map(p => mine(p)?.reserveStacks ?? null);
  if (!bustEarly) {
    const add = (p, count) => srv.post(api(event) + '/add-stack', { token: p.token, body: { count } });
    const s1 = await add(P[0], 1), s2 = await add(P[0], 5), s3 = await add(P[0], 1), s4 = await add(P[1], 1);
    check('manual reserve deployment', s1.status === 200 && s1.data.reserveStacks === 1, { status: s1.status, data: s1.data });
    check('deployment clamped to the reserves held', s2.status === 200 && s2.data.reserveStacks === 0 && s2.data.stack <= t.n_stacks * t.starting_stack + 2000, { status: s2.status, data: s2.data });
    check('no fourth stack', s3.status === 409, { status: s3.status, error: msg(s3) });
    facts.manual = { p0: s2.data, p1: s4.data };
    await until(() => Date.now() > lateEnd + 3000, 60_000, 250);
    const handNo = tables.get(P[0].tableId)?.handNo || 0;
    await until(() => (tables.get(P[0].tableId)?.handNo || 0) > handNo + 1, 30_000);
    facts.reservesAfterClose = P.map(p => mine(p)?.reserveStacks ?? null);
    check('reserves deployed automatically when late registration closes', P.every(p => (mine(p)?.reserveStacks || 0) === 0), facts.reservesAfterClose);
    const s5 = await add(P[2], 1);
    check('nothing left to deploy after the automatic deployment', s5.status === 409, { status: s5.status, error: msg(s5) });
  } else {
    facts.bustsWithReserves = [];
    const seen = new Set();
    onState = (p, st) => {
      const me = mine(p);
      if (me && !live(st) && me.stack === 0 && !seen.has(p.id)) { seen.add(p.id); facts.bustsWithReserves.push({ player: p.i, handNo: st.handNo, reserveStacks: me.reserveStacks ?? 0 }); }
    };
  }
  for (const p of P) p.policy = 'allin';
  const end = await settle(event);
  check('winner holds entries x stacks x starting stack', end.winnerStack === issued, { winnerStack: end.winnerStack, issued });
  return { ...end, issued, lateRegOpenAtEnd: Date.now() < lateEnd };
}

// ---- Unregister cutoff (G24), early-bird chips (G25), four-table limit (G28) ----
async function misc() {
  await boot();
  const daily = 'gg-daily-guarantees-nlh';
  const a = await mkPlayer(), b = await mkPlayer();
  const t = row(daily);
  const setStart = (id, ms) => db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() + ms).toISOString(), id);
  setStart(daily, 10 * 60_000);
  await enter(a, daily);
  const u1 = await srv.post(api(daily) + '/unregister', { token: a.token });
  check('unregister allowed before the cutoff, full refund', u1.status === 200 && bal(a) === FUNDS, { status: u1.status, balance: bal(a) });
  await enter(a, daily);
  setStart(daily, 90_000);
  const u2 = await srv.post(api(daily) + '/unregister', { token: a.token });
  check('unregister refused inside the 2-minute cutoff (G24)', u2.status === 409 && bal(a) === FUNDS - t.buyin - t.fee, { status: u2.status, error: msg(u2) });
  setStart(daily, 150_000);
  const u3 = await srv.post(api(daily) + '/unregister', { token: a.token });
  check('unregister allowed 2.5 minutes before start', u3.status === 200, { status: u3.status, error: msg(u3) });

  // Early bird: both register before the start of an event seeded with early_bird_pct 10.
  setStart(daily, 10 * 60_000);
  await enter(a, daily); await enter(b, daily);
  const flags = db.prepare('SELECT user_id, early_bird, entries FROM tournament_reentries WHERE tournament_id=?').all(daily);
  db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 2000).toISOString(), daily);
  for (const p of [a, b]) { await attach(p); await play(p, daily); }
  await until(() => cur(a) && cur(b), 5000);
  const stacks = [a, b].map(p => cur(p).stack + (cur(p).totalBet || 0));
  const bonus = Math.floor(t.starting_stack * t.early_bird_pct / 100);
  facts.earlyBird = { early_bird_pct: t.early_bird_pct, flags, stacks, expectedWithBonus: t.starting_stack + bonus };
  check('early-bird registrants are flagged', flags.length === 2 && flags.every(f => f.early_bird === 1), flags);
  check('early-bird registrants start with bonus chips (G25)', stacks.every(s => s === t.starting_stack + bonus), facts.earlyBird);

  // Four-table limit. c sits at four live events, then registers for a fifth.
  const events = ['gg-bounty-hunters-pko', 'gg-ocean-ko-nlh', 'gg-phoenix-rebuy', 'gg-nstack-3', 'gg-omaholic-plo-pko'];
  const c = await mkPlayer(), d = await mkPlayer(), e = await mkPlayer(), f = await mkPlayer();
  for (const p of [c, d, e, f]) await attach(p);
  for (const id of events.slice(0, 4)) {
    await enter(c, id); await enter(d, id);
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 2000).toISOString(), id);
    await play(c, id); await play(d, id);
  }
  const fifth = await enter(c, events[4]);
  check('fifth simultaneous table refused at registration (G28)', fifth.status === 409 && fifth.charged === 0, { status: fifth.status, error: msg(fifth) });
  // e registers for five events before any of them starts; the field then starts all five.
  const more = ['gg-masters-freezeout', 'gg-mystery-bounty-main', 'gg-weekender-day1a', 'gg-multi-seat-sat', 'gg-survival-bounty'];
  const pre = [];
  for (const id of more) { pre.push((await enter(e, id)).status); await enter(f, id); }
  const seats = [];
  for (const id of more) {
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 2000).toISOString(), id);
    const r = await srv.post(api(id) + '/play', { token: e.token });
    seats.push({ id, status: r.status, tableId: r.data?.tableId || null, error: msg(r) });
    await srv.post(api(id) + '/play', { token: f.token });
  }
  const liveSeats = new Set(seats.filter(s => s.status === 200).map(s => s.tableId)).size;
  facts.fourTableLimit = { preRegistered: pre, seats, liveSeats };
  check('a player never holds more than four live tournament seats (G28)', liveSeats <= 4, { liveSeats, preRegistered: pre });
  return {};
}

const run = { misc, phoenix, 'phoenix-hu': phoenixHeadsUp,
  'reentry-daily': () => reentry('gg-daily-guarantees-nlh'),
  'reentry-pko': () => reentry('gg-bounty-hunters-pko'),
  'reentry-ocean': () => reentry('gg-ocean-ko-nlh', { closeAfterS: 60 }),
  'nstack-deploy': () => nstack(false), 'nstack-bust': () => nstack(true) }[scenario];
if (!run) { console.error('usage: gg-entry-flows.mjs <misc|phoenix|phoenix-hu|reentry-daily|reentry-pko|reentry-ocean|nstack-deploy|nstack-bust>'); process.exit(2); }

let result = {};
try {
  result = await run() || {};
} catch (err) {
  check('scenario ran to its end', false, String(err?.stack || err).slice(0, 600));
} finally {
  onState = null;
  await Promise.all(players.filter(p => p.sock).map(p => p.sock.close().catch(() => {})));
  db?.close();
  if (srv) { await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true }); }
}
const socketErrors = [...new Set(players.flatMap(p => p.errors))];
const failed = checks.filter(c => !c.pass);
const report = { scenario, passed: checks.length - failed.length, failed, facts, result,
  socketErrors, serverErrors: [...new Set(serverErrors)].slice(0, 12), checks: checks.map(c => `${c.pass ? 'PASS' : 'FAIL'} ${c.name}`) };
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report, null, 1));
process.exit(failed.length ? 1 : 0);
