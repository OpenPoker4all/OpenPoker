// SPDX-License-Identifier: AGPL-3.0-only
// Human-pace audit of one seeded GG-curve catalog event on an isolated real server.
// Unlike gg-large-field.mjs the bots think before every action (a deterministic 250-900 ms from
// player id + hand + turn), so hands last several seconds and many flights are mid-hand at any
// moment. The run records when every hand starts and ends on every table and measures table
// balancing, hand-for-hand rounds, final-table formation, the Time-Limited Survival cutoff, the
// Day 1 advance stop and the synchronized :55 break, then reconciles the ledger.
//
//   node research/tournament-audit/gg-human-pace.mjs gg-masters-freezeout 81
//   AUDIT_CLOCK_MMSS=54:20 AUDIT_BREAK_LEN_MIN=1 node research/tournament-audit/gg-human-pace.mjs gg-daily-guarantees-nlh 32
//
// Env: AUDIT_DEADLINE_MS (240000), AUDIT_PUSH_AFTER_MS (40% of the deadline: shoves get frequent
// from then on so the run ends), AUDIT_SHOVE (0.12), AUDIT_PUSH_SHOVE (0.5), AUDIT_THINK_MIN_MS /
// AUDIT_THINK_MAX_MS (250 / 900), AUDIT_BUBBLE_HOLD_MS (30000: how long the field plays tight on
// the bubble), AUDIT_SURVIVAL_CUTOFF_S (60: seconds after the start at which a Time-Limited
// Survival event reaches its limit), AUDIT_CLOCK_MMSS (server wall clock at launch, e.g. 54:20 to
// cross the :55 break), AUDIT_BREAK_LEN_MIN / AUDIT_BLIND_MIN (override the event's break length
// and level length in the throwaway database), AUDIT_OUT (JSON report path).
// Exit code 0: completed and reconciled. 1: a check failed (see "findings").
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';
import { ggBuyinSplit, ggPayoutTable } from '../../app/server/gg-tournament-rules.js';

const HOUR_MS = 3_600_000;
if (process.env.AUDIT_CLOCK_MMSS && !process.env.DANGG_AUDIT_CLOCK_SHIFT_MS) {
  const [mm, ss] = process.env.AUDIT_CLOCK_MMSS.split(':').map(Number);
  const real = Date.now();
  process.env.DANGG_AUDIT_CLOCK_SHIFT_MS = String(Math.floor(real / HOUR_MS) * HOUR_MS + mm * 60_000 + (ss || 0) * 1000 - real);
}
await import('./audit-clock.cjs');

const event = process.argv[2];
const players = Number(process.argv[3]) || 48;
const num = (name, fallback) => (process.env[name] === undefined || process.env[name] === '' ? fallback : Number(process.env[name]));
const DEADLINE_MS = num('AUDIT_DEADLINE_MS', 240_000);
const PUSH_AFTER_MS = num('AUDIT_PUSH_AFTER_MS', Math.round(DEADLINE_MS * 0.4));
const SHOVE_RATE = num('AUDIT_SHOVE', 0.12);
const PUSH_SHOVE_RATE = num('AUDIT_PUSH_SHOVE', 0.5);
const THINK_MIN_MS = num('AUDIT_THINK_MIN_MS', 250);
const THINK_MAX_MS = num('AUDIT_THINK_MAX_MS', 900);
const BUBBLE_HOLD_MS = num('AUDIT_BUBBLE_HOLD_MS', 30_000);
const SURVIVAL_CUTOFF_S = num('AUDIT_SURVIVAL_CUTOFF_S', 60);
const FUNDS_CENTS = 100_000 * 100;
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
const POLL_MS = 500;
const IMBALANCE_SUSPECT_MS = 30_000; // two full human-pace hands with their post-hand delays
const LONE_SEAT_SUSPECT_MS = 20_000;
const FINAL_TABLE_SUSPECT_MS = 25_000;
const STARVED_SUSPECT_MS = 40_000;
const CUTOFF_SUSPECT_MS = 30_000;
const RESUME_SUSPECT_MS = 15_000;
if (!event) { console.error('usage: gg-human-pace.mjs <event-id> [players]'); process.exit(2); }

/** Deterministic value in [0,1) from the player, the hand and a salt (FNV-1a). */
function roll(...parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.join(':')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 0x100000000;
}

const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
db.exec('PRAGMA busy_timeout = 5000');
const api = '/api/tournaments/' + event;
const sockets = [], errors = [], findings = [], notes = [], picks = [], samples = [];
let staleErrors = 0, started = 0, lastHand = 0, bubbleSeenAt = 0;
const actions = { allin: 0, call: 0, check: 0, fold: 0 };
const hands = new Map(); // tableId -> [{ handNo, start, end, players, h4h, level }]
const frames = new Map(); // tableId -> last compact frame
const levels = []; // { at, level, nextBlindAt, breakUntil } whenever one of them changes
const fftTimeline = []; // { at, active, queue }
const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(event)?.status;
const since = () => Date.now() - started;
/** Flight label: T1 for the first table, T2 for `tourney-<event>-1`, ... */
const short = id => 'T' + (Number(String(id).slice(('tourney-' + event).length + 1) || 0) + 1);
let result = { event, players };

/** One mood per player and hand: shove, call anything, or check/fold. */
function decide(id, st, me) {
  const toCall = Math.max(0, Number(st.currentBet) - Number(me.bet || 0));
  const left = Number(st.tournament?.playersLeft) || 99;
  const base = since() > PUSH_AFTER_MS ? PUSH_SHOVE_RATE : SHOVE_RATE;
  const bubbleLeft = Number(st.tournament?.bubbleLeft) || 0;
  const onBubble = bubbleLeft === 1;
  if (onBubble && !bubbleSeenAt) bubbleSeenAt = Date.now();
  // Play tight from three places off the money and on the bubble for a while, so the field
  // arrives at the bubble one bust at a time and hand-for-hand lasts several rounds.
  const tight = bubbleLeft >= 1 && bubbleLeft <= 3 && (!bubbleSeenAt || Date.now() - bubbleSeenAt < BUBBLE_HOLD_MS);
  const shove = tight ? (onBubble ? 0.02 : bubbleLeft === 2 ? 0.04 : 0.08) : left <= 3 ? 0.6 : left <= 9 ? Math.max(0.3, base) : base;
  const mood = roll(id, st.handNo, 'mood');
  if (mood < shove) return 'allin';
  if (mood < shove + (tight ? 0.15 : 0.3)) return toCall > 0 ? 'call' : 'check';
  return toCall > 0 ? 'fold' : 'check';
}

function noteFrame(st) {
  const at = since();
  const live = !['idle', 'ended'].includes(st.street);
  const list = hands.get(st.id) || [];
  if (!hands.has(st.id)) hands.set(st.id, list);
  const last = list.at(-1);
  const t = st.tournament;
  if (live && Number(st.handNo) > (last?.handNo || 0)) {
    if (last && last.end == null) last.end = at;
    list.push({ handNo: st.handNo, start: at, end: null, players: st.players.filter(p => !p.empty).length,
      h4h: !!t.handForHand, left: t.playersLeft, tables: t.tables, level: t.level });
  } else if (!live && last && last.handNo === st.handNo && last.end == null) last.end = at;
  // One entry per level and break state; a paused clock moves nextBlindAt every tick, so the
  // entry keeps the latest value seen instead of growing by one row per frame.
  const prev = levels.at(-1);
  if (!prev || prev.level !== t.level || prev.breakUntil !== (t.breakUntil ?? null))
    levels.push({ at, level: t.level, nextBlindAt: t.nextBlindAt ?? null, firstNextBlindAt: t.nextBlindAt ?? null, breakUntil: t.breakUntil ?? null });
  else prev.nextBlindAt = t.nextBlindAt ?? null;
  const fft = t.fft ? { active: !!t.fft.seatPickActive, queue: t.fft.pickQueue?.length ?? 0 } : null;
  if (fft && (fftTimeline.at(-1)?.active !== fft.active || fftTimeline.at(-1)?.queue !== fft.queue)) fftTimeline.push({ at, ...fft });
}

try {
  const seeded = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
  if (!seeded) throw new Error('Unknown catalog event ' + event);
  if (process.env.AUDIT_BREAK_LEN_MIN) db.prepare('UPDATE tournaments SET break_len_min=? WHERE id=?').run(Number(process.env.AUDIT_BREAK_LEN_MIN), event);
  if (process.env.AUDIT_BLIND_MIN) db.prepare('UPDATE tournaments SET blind_speed=? WHERE id=?').run(Number(process.env.AUDIT_BLIND_MIN), event);
  const seatsPerTable = Number(seeded.seats_per_table) || 6;
  const finalSeats = Math.max(seatsPerTable, Number(seeded.final_table_seats) || 0);
  const entrants = [];
  for (let i = 0; i < players; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `hpaudit_${i}`, nick: `Pace${i}`, password: 'fixture-password-11' } });
    if (r.status !== 200) throw new Error('register account: ' + JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS_CENTS, r.data.user.id);
    const reg = await srv.post(api + '/register', { token: r.data.token });
    if (reg.status !== 200) throw new Error(`register entry ${i}: ${reg.status} ${JSON.stringify(reg.data)}`);
    entrants.push({ id: r.data.user.id, token: r.data.token });
  }
  const ids = new Set(entrants.map(e => e.id));

  for (const e of entrants) {
    const sock = srv.socket(e.token); sockets.push(sock); await sock.opened;
    const acted = new Set(); const picked = new Set(); e.assigned = null; e.sock = sock;
    sock.ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.type === 'error') { if (m.stale) staleErrors++; else errors.push(m.error); return; }
      if (m.type === 'table_move') { e.assigned = m.tableId; e.moves = (e.moves || 0) + 1; sock.send({ type: 'join_table', tableId: m.tableId }); return; }
      const st = m.state;
      if (m.type !== 'state' || !st?.tournament || st.id !== e.assigned || !started) return;
      lastHand = Math.max(lastHand, Number(st.handNo) || 0);
      noteFrame(st);
      const seated = st.players.filter(p => !p.empty);
      if (seated.length > st.seats) findings.push(`table ${st.id} showed ${seated.length} players on ${st.seats} seats (hand ${st.handNo})`);
      frames.set(st.id, { at: since(), handNo: st.handNo, street: st.street, actor: st.actor, seats: st.seats,
        players: seated.map(p => ({ id: p.id, seat: p.seat, stack: p.stack, sittingOut: !!p.sittingOut })),
        t: { playersLeft: st.tournament.playersLeft, tables: st.tournament.tables, handForHand: st.tournament.handForHand,
          bubbleLeft: st.tournament.bubbleLeft, level: st.tournament.level, breakUntil: st.tournament.breakUntil, winner: st.tournament.winner } });
      const me = seated.find(p => p.id === e.id);
      if (!me) return;
      if (me.sittingOut && !e.satBack) { e.satBack = true; e.sitOuts = (e.sitOuts || 0) + 1; sock.send({ type: 'sit_out', tableId: st.id, value: false }); setTimeout(() => { e.satBack = false; }, 2000); }
      const fft = st.tournament.fft;
      if (fft?.seatPickActive && fft.pickQueue?.[0]?.id === e.id && !picked.has(fft.pickQueue.length)) {
        picked.add(fft.pickQueue.length);
        const want = roll(e.id, 'seat') < 0.5 ? me.seat : (me.seat + 1) % st.seats;
        // A person takes a moment to choose a seat as well.
        setTimeout(() => srv.post(api + '/pick-seat', { token: e.token, body: { seat: want } }).then(async first => {
          let res = first;
          if (res.status !== 200 && want !== me.seat) res = await srv.post(api + '/pick-seat', { token: e.token, body: { seat: me.seat } });
          picks.push({ id: e.id, from: me.seat, want, status: res.status, error: res.data?.error, at: since() });
        }).catch(err => picks.push({ id: e.id, error: err.message })), 1500);
      }
      const key = [st.id, st.handNo, st.turnNo].join(':');
      if (st.actor === e.id && !acted.has(key)) {
        acted.add(key);
        const action = decide(e.id, st, me);
        const think = Math.round(THINK_MIN_MS + roll(e.id, st.handNo, st.turnNo, 'think') * (THINK_MAX_MS - THINK_MIN_MS));
        setTimeout(() => { actions[action]++; sock.send({ type: 'action', action, tableId: st.id, handNo: st.handNo, turnNo: st.turnNo }); }, think);
      }
    });
  }

  // Start now with registration closed, so the field and the payout table are final. A
  // Time-Limited Survival event starts late enough for its limit to fall inside the run.
  const limitMin = Number(seeded.time_limit_min) || 0;
  const startedAgoMs = limitMin > 0 ? Math.max(5000, limitMin * 60_000 - SURVIVAL_CUTOFF_S * 1000) : 5000;
  const startAtMs = Date.now() - startedAgoMs;
  db.prepare('UPDATE tournaments SET start_at=?, late_reg=0 WHERE id=?').run(new Date(startAtMs).toISOString(), event);
  for (const e of entrants) {
    let play;
    for (let attempt = 0; attempt < 40; attempt++) {
      play = await srv.post(api + '/play', { token: e.token });
      if (play.status === 200 || /Register first|has finished/.test(play.data?.error || '')) break;
      await sleep(250);
    }
    if (play.status !== 200) { notes.push(`play ${e.id}: ${play.status} ${JSON.stringify(play.data)}`); continue; }
    if (!started) started = Date.now();
    e.assigned = play.data.tableId; e.sock.send({ type: 'join_table', tableId: e.assigned });
  }
  if (!started) throw new Error('nobody could be seated');
  const limitAt = limitMin > 0 ? startAtMs + limitMin * 60_000 - started : null; // ms since `started`
  const hourStart = Math.floor(started / HOUR_MS) * HOUR_MS;
  const breakLenMs = (Number(process.env.AUDIT_BREAK_LEN_MIN) || Number(seeded.break_len_min) || 0) * 60_000;
  const breakFrom = hourStart + 55 * 60_000 - started, breakTo = breakFrom + breakLenMs; // ms since `started`

  let polling = true;
  const poller = (async () => {
    while (polling) {
      try {
        const d = (await srv.get(api)).data;
        if (d && Array.isArray(d.tables)) samples.push({ at: since(), left: d.playersLeft, status: d.tournament?.status,
          tables: d.tables.map(t => ({ index: t.index, players: t.players, seats: t.seats })), h4h: !!d.handForHand,
          paid: d.placesPaid, pool: d.prizePool, level: d.level ?? d.tournament?.level ?? null });
      } catch { /* the next sample retries */ }
      await sleep(POLL_MS);
    }
  })();
  while (since() < DEADLINE_MS && status() !== 'completed') await sleep(250);
  polling = false; await poller;
  await sleep(500);

  const final = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
  const tx = db.prepare('SELECT id, user_id, kind, amount, currency, memo, reference FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  const sum = kinds => tx.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + x.amount, 0);
  const byKind = {};
  for (const x of tx) byKind[`${x.kind}/${x.currency}`] = (byKind[`${x.kind}/${x.currency}`] || 0) + x.amount;
  const detail = (await srv.get(api)).data;
  const publishedPool = Number(detail?.prizePool ?? detail?.tournament?.prizePool);
  const prizes = sum(PRIZE_KINDS), bounties = sum(BOUNTY_KINDS);
  const entries = tx.filter(x => x.kind === 'tourney_buyin').length;
  const split = ggBuyinSplit(final);
  const completed = final.status === 'completed';
  const day1 = final.phase_type === 'day1';
  const allHands = [...hands].flatMap(([table, list]) => list.map(h => ({ table: short(table), ...h })));
  const handSeconds = allHands.filter(h => h.end != null).map(h => (h.end - h.start) / 1000).sort((a, b) => a - b);
  result = { ...result, status: final.status, mode: final.mode, variant: final.bounty_variant || '', seatsPerTable, finalSeats,
    seconds: Math.round(since() / 1000), handsDealt: allHands.length, lastHandNo: lastHand,
    handSeconds: handSeconds.length ? { median: handSeconds[handSeconds.length >> 1], p90: handSeconds[Math.floor(handSeconds.length * 0.9)], max: handSeconds.at(-1) } : null,
    actions, tableMoves: entrants.reduce((s, e) => s + (e.moves || 0), 0), sitOutsReturned: entrants.reduce((s, e) => s + (e.sitOuts || 0), 0),
    entries, publishedPool, prizes, bounties, byKind, errors: [...new Set(errors)], staleErrors, notes };

  if (!completed) {
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    const room = saved ? JSON.parse(saved) : null;
    result.stuck = { lastSample: samples.at(-1), lastFrames: Object.fromEntries(frames),
      room: room && { savedAgoMs: Date.now() - room.savedAt, level: room.level, finalTable: room.finalTable, roundDue: room.roundDue, finished: room.finished?.length, winner: room.winner,
        flights: room.flights?.map(f => ({ id: f.id, handNo: f.handNo, players: f.players.map(p => ({ id: p.id, seat: p.seat, stack: p.stack, away: p.away, sittingOut: p.sittingOut })) })) } };
    findings.push(`did not complete within ${DEADLINE_MS / 1000}s (status ${final.status}, last hand ${lastHand}, players left ${samples.at(-1)?.left})`);
  }

  // Money: placement prizes equal the published pool, bounties are conserved, wallets follow the ledger.
  const rolled = limitMin > 0 ? prizes - publishedPool : 0;
  if (completed && !day1) {
    const placeOf = new Map();
    for (const x of tx.filter(r => r.kind === 'tourney_win' || r.kind === 'tourney_payout')) {
      const place = x.kind === 'tourney_win' ? 1 : Number(String(x.memo || '').match(/finished (\d+)(?:st|nd|rd|th)$/)?.[1]);
      if (Number.isInteger(place)) placeOf.set(x.user_id, { place, amount: x.amount });
    }
    const taken = new Set([...placeOf.values()].map(p => p.place));
    const gaps = Array.from({ length: entrants.length }, (_, i) => i + 1).filter(p => !taken.has(p));
    const table = ggPayoutTable(entrants.length, publishedPool + Math.max(0, rolled), { mode: final.mode });
    const wrong = [...placeOf].filter(([, p]) => (table.find(r => r.place === p.place)?.amount || 0) !== p.amount).length;
    result.places = { ranked: placeOf.size, gaps: gaps.slice(0, 12), paidPlaces: table.length, wrongAmounts: wrong };
    if (placeOf.size !== entrants.length) findings.push(`${entrants.length - placeOf.size} entrant(s) have no finishing place`);
    if (gaps.length) findings.push(`places never awarded: ${gaps.slice(0, 12).join(',')}`);
    if (wrong) findings.push(`${wrong} placement prize(s) differ from ggPayoutTable`);
    if (prizes !== publishedPool) findings.push(`placement prizes ${prizes} differ from the published pool ${publishedPool}`);
    if (!tx.some(x => x.kind === 'tourney_win')) findings.push('no winner prize entry');
    const funded = entries * split.bountyShare;
    if (final.mode === 'BOUNTY') {
      result.bounty = { funded, credited: bounties, rolledIntoPrizePool: rolled, difference: bounties + rolled - funded };
      if (bounties + rolled !== funded) findings.push(`bounty credits ${bounties} (+${rolled} rolled into the pool) differ from the funded bounty pool ${funded}`);
    } else if (bounties) findings.push(`a non-bounty event credited ${bounties} in bounties`);
  }
  const drift = [];
  for (const e of entrants) {
    const balance = db.prepare('SELECT balance FROM users WHERE id=?').get(e.id).balance;
    const moved = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE user_id=? AND currency='PLAY'").get(e.id).n;
    if (balance !== FUNDS_CENTS + moved * 100) drift.push({ id: e.id, balance, expected: FUNDS_CENTS + moved * 100 });
  }
  if (drift.length) findings.push(`${drift.length} wallet(s) differ from their ledger: ` + JSON.stringify(drift.slice(0, 3)));
  if (tx.some(x => !ids.has(x.user_id))) findings.push('a ledger entry names a non-entrant');
  const negative = db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n;
  if (negative) findings.push(`${negative} account(s) ended with a negative balance`);
  if (result.errors.length) findings.push('socket errors: ' + result.errors.slice(0, 5).join(' | '));

  // 1. Tables: balance, spare tables, lone seats, starved tables.
  const live = samples.filter(s => s.status === 'running' && s.tables.length);
  const sizes = s => s.tables.map(t => t.players);
  const inBreak = at => breakLenMs > 0 && at >= breakFrom && at < breakTo;
  const streak = bad => { let best = { ms: 0 }, from = null;
    for (const s of live) { if (bad(s)) { from ??= s; if (s.at - from.at >= best.ms) best = { ms: s.at - from.at, first: from, sample: s }; } else from = null; }
    return best; };
  const show = b => (b.sample ? { ms: b.ms, fromS: Math.round(b.first.at / 1000), left: `${b.first.left}->${b.sample.left}`, sizes: `${sizes(b.first).join('/')} -> ${sizes(b.sample).join('/')}` } : { ms: 0 });
  const imbalance = streak(s => !inBreak(s.at) && s.tables.length > 1 && Math.max(...sizes(s)) - Math.min(...sizes(s)) >= 2);
  const spare = streak(s => !inBreak(s.at) && s.tables.length > 1 && s.left > finalSeats && s.tables.length > Math.ceil(s.left / seatsPerTable));
  const lone = streak(s => !inBreak(s.at) && s.tables.length > 1 && sizes(s).some(n => n === 1));
  const shortTable = streak(s => !inBreak(s.at) && s.tables.length > 1 && sizes(s).some(n => n > 0 && n < 3));
  const lateFinal = streak(s => !inBreak(s.at) && s.tables.length > 1 && s.left > 0 && s.left <= finalSeats);
  const imbalanceTotalMs = live.filter(s => !inBreak(s.at) && s.tables.length > 1 && Math.max(...sizes(s)) - Math.min(...sizes(s)) >= 2).length * POLL_MS;
  const multiTableMs = live.filter(s => s.tables.length > 1).length * POLL_MS;
  // Longest wait between one hand ending and the next starting on the same table.
  const waits = [];
  for (const [table, list] of hands) for (let i = 1; i < list.length; i++) {
    const from = list[i - 1].end ?? list[i - 1].start, to = list[i].start;
    if ((breakLenMs > 0 && from < breakTo && to > breakFrom) || (limitAt != null && to > limitAt && from < limitAt + 60_000)) continue;
    waits.push({ table: short(table), afterHand: list[i - 1].handNo, waitMs: to - from, atS: Math.round(from / 1000), h4h: list[i].h4h, left: list[i].left });
  }
  waits.sort((a, b) => b.waitMs - a.waitMs);
  const waitMs = waits.map(w => w.waitMs).sort((a, b) => a - b);
  result.tables = { opened: hands.size, maxTablesLive: Math.max(0, ...live.map(s => s.tables.length)), startSizes: live[0] && sizes(live[0]).join('/'),
    multiTableSeconds: Math.round(multiTableMs / 1000), imbalanceTotalSeconds: Math.round(imbalanceTotalMs / 1000),
    longestImbalance: show(imbalance), longestSpareTable: show(spare), longestLoneSeat: show(lone), longestShortTable: show(shortTable),
    betweenHandsMs: waitMs.length ? { median: waitMs[waitMs.length >> 1], p90: waitMs[Math.floor(waitMs.length * 0.9)], max: waitMs.at(-1) } : null,
    longestWaits: waits.slice(0, 5) };
  if (imbalance.ms >= IMBALANCE_SUSPECT_MS) findings.push(`flights stayed two or more seats apart for ${Math.round(imbalance.ms / 1000)}s (${show(imbalance).sizes})`);
  if (lone.ms >= LONE_SEAT_SUSPECT_MS) findings.push(`a player sat alone at a table for ${Math.round(lone.ms / 1000)}s while other tables played (${show(lone).sizes})`);
  if (spare.ms >= IMBALANCE_SUSPECT_MS) findings.push(`a spare table stayed open for ${Math.round(spare.ms / 1000)}s (${show(spare).sizes})`);
  if (waits[0]?.waitMs >= STARVED_SUSPECT_MS) findings.push(`table ${waits[0].table} waited ${Math.round(waits[0].waitMs / 1000)}s for its next hand after hand ${waits[0].afterHand}`);

  // 2. Hand-for-hand: rounds must not overlap, and it ends when the bubble bursts.
  const bubbleSamples = live.filter(s => s.paid > 0 && s.left === s.paid + 1 && s.tables.length > 1);
  const h4hSamples = live.filter(s => s.h4h);
  if (Number(seeded.hand_for_hand) && (bubbleSamples.length || h4hSamples.length)) {
    const from = Math.min(bubbleSamples[0]?.at ?? Infinity, h4hSamples[0]?.at ?? Infinity);
    const to = Math.max(bubbleSamples.at(-1)?.at ?? 0, h4hSamples.at(-1)?.at ?? 0);
    const rounds = []; // k-th hand each table started inside the window
    const perTable = {};
    for (const [table, list] of hands) {
      const mine = list.filter(h => h.h4h && h.start >= from - 1000);
      if (!mine.length) continue;
      perTable[short(table)] = mine.length;
      mine.forEach((h, k) => { (rounds[k] ||= []).push({ table: short(table), start: h.start, end: h.end, handNo: h.handNo }); });
    }
    const overlaps = [];
    for (let k = 1; k < rounds.length; k++) {
      const prevEnd = Math.max(...rounds[k - 1].map(h => h.end ?? h.start)), nextStart = Math.min(...rounds[k].map(h => h.start));
      if (nextStart < prevEnd - 250) overlaps.push({ round: k + 1, startedMsBeforePreviousRoundEnded: prevEnd - nextStart });
    }
    const off = live.filter(s => s.paid > 0 && s.left === s.paid + 1 && s.tables.length > 1 && !s.h4h);
    const stale = live.filter(s => s.h4h && !(s.paid > 0 && s.left === s.paid + 1));
    result.handForHand = { paid: bubbleSamples[0]?.paid ?? h4hSamples[0]?.paid, tablesOnBubble: bubbleSamples[0]?.tables.length ?? null,
      bubbleSeconds: Math.round((to - from) / 1000), flaggedSeconds: h4hSamples.length * POLL_MS / 1000,
      bubbleSecondsNotFlagged: off.length * POLL_MS / 1000, flaggedSecondsOffBubble: stale.length * POLL_MS / 1000, handsPerTable: perTable,
      rounds: rounds.map((r, k) => ({ round: k + 1, tables: r.length, startSpreadMs: Math.max(...r.map(h => h.start)) - Math.min(...r.map(h => h.start)),
        starts: r.map(h => `${h.table}@${(h.start / 1000).toFixed(1)}-${h.end == null ? '?' : (h.end / 1000).toFixed(1)}`).join(' ') })), overlaps };
    const counts = Object.values(perTable);
    if (overlaps.length) findings.push(`${overlaps.length} hand-for-hand round(s) started before the previous round ended: ` + JSON.stringify(overlaps[0]));
    if (counts.length > 1 && Math.max(...counts) - Math.min(...counts) > 1) findings.push(`hand-for-hand tables dealt unequal numbers of hands: ${JSON.stringify(perTable)}`);
    if (off.length * POLL_MS > 12_000) findings.push(`the field stood on the bubble on ${bubbleSamples[0]?.tables.length} tables for ${off.length * POLL_MS / 1000}s without the hand-for-hand flag`);
    if (stale.length * POLL_MS > 20_000) findings.push(`hand-for-hand stayed flagged for ${stale.length * POLL_MS / 1000}s away from the bubble`);
  } else if (Number(seeded.hand_for_hand)) notes.push('the bubble was never sampled on more than one table');

  // 3. Final table and the featured final table seat pick.
  const finalForm = live.find(s => s.tables.length === 1 && s.left > 1);
  const pickFrom = fftTimeline.find(f => f.active)?.at, pickTo = pickFrom != null ? fftTimeline.find(f => f.at > pickFrom && !f.active)?.at : null;
  const firstFinalHand = finalForm ? allHands.filter(h => h.start >= finalForm.at - POLL_MS).sort((a, b) => a.start - b.start)[0] : null;
  // The field first fits the final table at `fit`; a hand dealt after that on one of several
  // tables is a hand the final table never saw.
  const fit = live.find(s => s.left > 0 && s.left <= finalSeats && s.tables.length > 1);
  const dealtAfterFit = fit ? allHands.filter(h => h.start > fit.at + 1000 && Number(h.left) <= finalSeats && Number(h.tables) > 1) : [];
  result.finalTable = { formedAtS: finalForm ? Math.round(finalForm.at / 1000) : null, players: finalForm?.left ?? null, seats: finalForm?.tables[0].seats ?? null,
    fieldFitAtS: fit ? Math.round(fit.at / 1000) : null, leftWhenFieldFit: fit?.left ?? null,
    handsDealtOnSeveralTablesAfterFieldFit: dealtAfterFit.map(h => `${h.table}#${h.handNo}@${(h.start / 1000).toFixed(1)}s n${h.players} left${h.left}`),
    lateMs: lateFinal.ms, late: show(lateFinal), firstHandAfterMs: firstFinalHand && finalForm ? firstFinalHand.start - finalForm.at : null,
    seatPick: pickFrom != null ? { fromS: Math.round(pickFrom / 1000), seconds: pickTo != null ? Math.round((pickTo - pickFrom) / 1000) : null,
      picks: picks.length, ok: picks.filter(p => p.status === 200).length, failed: picks.filter(p => p.status !== 200).slice(0, 4) } : null };
  if (lateFinal.ms >= FINAL_TABLE_SUSPECT_MS) findings.push(`the last ${lateFinal.first.left} players stayed on ${lateFinal.first.tables.length} tables for ${Math.round(lateFinal.ms / 1000)}s instead of forming the final table`);
  if (finalForm && finalForm.left > finalSeats) findings.push(`one table held ${finalForm.left} players, above the final-table size ${finalSeats}`);
  if (dealtAfterFit.length) findings.push(`${dealtAfterFit.length} fresh hand(s) were dealt on separate tables after the field (${fit.left} left) already fit the final table: ${result.finalTable.handsDealtOnSeveralTablesAfterFieldFit.join(' ')}`);
  if (Number(seeded.featured_final_table) && finalForm && pickFrom == null) findings.push('the featured final table formed without a seat pick');
  if (pickFrom != null && pickTo == null) findings.push('the featured final table seat pick never ended');

  // 4. Time-Limited Survival: no new hand after the limit, a prompt cutoff, play resumes.
  if (limitAt != null) {
    const topN = Number(seeded.survival_top_n) || 0;
    const before = live.filter(s => s.at <= limitAt).at(-1);
    const cut = live.find(s => s.at > limitAt && topN && s.left <= topN);
    const lateHands = allHands.filter(h => h.start > limitAt + 250 && (!cut || h.start < cut.at - POLL_MS));
    const running = allHands.filter(h => h.start <= limitAt && (h.end == null || h.end > limitAt));
    const resumed = cut ? allHands.filter(h => h.start >= cut.at - POLL_MS).sort((a, b) => a.start - b.start)[0] : null;
    result.survival = { limitAtS: Math.round(limitAt / 1000), leftAtLimit: before?.left ?? null, tablesAtLimit: before?.tables.length ?? null, topN,
      handsRunningAtLimit: running.length, lastRunningHandEndedAfterMs: running.length ? Math.max(...running.map(h => (h.end ?? limitAt) - limitAt)) : 0,
      handsStartedAfterLimit: lateHands.map(h => `${h.table}#${h.handNo}@+${((h.start - limitAt) / 1000).toFixed(1)}s`),
      cutoffAfterMs: cut ? cut.at - limitAt : null, leftAfterCutoff: cut?.left ?? null, tablesAfterCutoff: cut?.tables.length ?? null,
      resumedAfterMs: resumed && cut ? resumed.start - cut.at : null, poolBefore: before?.pool ?? null, poolAfter: cut?.pool ?? null, rolledBounties: rolled };
    if (!cut) findings.push(`the survival cutoff was never taken (limit at ${Math.round(limitAt / 1000)}s, ${before?.left} left)`);
    else if (cut.at - limitAt > CUTOFF_SUSPECT_MS) findings.push(`the survival cutoff came ${Math.round((cut.at - limitAt) / 1000)}s after the limit`);
    if (lateHands.length) findings.push(`${lateHands.length} hand(s) started after the time limit and before the cutoff`);
    if (cut && !resumed && completed === false) findings.push('play did not resume after the survival cutoff');
    if (cut && resumed && resumed.start - cut.at > RESUME_SUSPECT_MS) findings.push(`play resumed ${Math.round((resumed.start - cut.at) / 1000)}s after the survival cutoff`);
  }

  // 5. Day 1 flight: stops at its advance target.
  if (day1) {
    const target = Math.max(1, Math.ceil(entrants.length * ((Number(seeded.day1_advance_pct) || 15) / 100)));
    const qualifiers = db.prepare('SELECT COUNT(*) n FROM tournament_phase_qualifiers WHERE source_tournament_id=?').get(event)?.n ?? null;
    const hit = live.find(s => s.left <= target);
    const lateHands = hit ? allHands.filter(h => h.start > hit.at + POLL_MS) : [];
    const above = live.filter(s => s.left > target).at(-1);
    result.day1 = { target, qualifiers, leftBeforeStop: above?.left ?? null, leftAtStop: hit?.left ?? null, stopAtS: hit ? Math.round(hit.at / 1000) : null,
      handsStartedAfterStop: lateHands.map(h => `${h.table}#${h.handNo}@+${((h.start - hit.at) / 1000).toFixed(1)}s`),
      completedAfterStopMs: hit && completed ? (samples.find(s => s.at > hit.at && s.status === 'completed')?.at ?? since()) - hit.at : null };
    if (qualifiers != null && completed && qualifiers > target) findings.push(`${qualifiers} players advanced, above the target ${target}`);
    if (qualifiers != null && completed && qualifiers < 1) findings.push('the flight completed without a qualifier');
    if (lateHands.length) findings.push(`${lateHands.length} hand(s) started after the field reached the advance target`);
  }

  // 6. Synchronized break: every table stops within one hand, the level clock waits, play resumes together.
  if (breakLenMs > 0 && breakFrom > 0 && breakFrom < since()) {
    const tablesAtBreak = live.filter(s => s.at <= breakFrom).at(-1)?.tables.length ?? null;
    const during = allHands.filter(h => h.start >= breakFrom + 250 && h.start < breakTo - 250);
    const running = allHands.filter(h => h.start < breakFrom && (h.end == null || h.end > breakFrom));
    const firstAfter = {};
    for (const h of allHands.filter(x => x.start >= breakTo - 250).sort((a, b) => a.start - b.start)) firstAfter[h.table] ??= h.start - breakTo;
    const at = t => levels.filter(l => l.at <= t).at(-1);
    const l0 = at(breakFrom), l1 = at(breakTo + 3000) || levels.at(-1);
    const flagged = levels.filter(l => l.breakUntil && l.at >= breakFrom - 2000 && l.at < breakTo);
    result.break = { breakFromS: Math.round(breakFrom / 1000), breakSeconds: breakLenMs / 1000, tablesAtBreak,
      handsRunningAtBreak: running.length, lastRunningHandEndedAfterMs: running.length ? Math.max(...running.map(h => (h.end ?? breakFrom) - breakFrom)) : 0,
      handsStartedDuringBreak: during.map(h => `${h.table}#${h.handNo}@+${((h.start - breakFrom) / 1000).toFixed(1)}s`),
      firstHandAfterBreakMs: firstAfter, breakFlagFirstSeenAfterMs: flagged.length ? flagged[0].at - breakFrom : null,
      levelBefore: l0 && { level: l0.level, nextBlindInS: l0.nextBlindAt ? Math.round(((l0.breakUntil ? l0.firstNextBlindAt : l0.nextBlindAt) - started - breakFrom) / 1000) : null },
      levelAfter: l1 && { level: l1.level, nextBlindInS: l1.nextBlindAt ? Math.round((l1.nextBlindAt - started - breakTo) / 1000) : null },
      levelTimeline: levels.filter(l => l.at >= breakFrom - 20_000 && l.at <= breakTo + 20_000).map(l => `${(l.at / 1000).toFixed(1)}s L${l.level} next@${l.nextBlindAt ? ((l.nextBlindAt - started) / 1000).toFixed(1) : '-'} brk${l.breakUntil ? ((l.breakUntil - started) / 1000).toFixed(1) : '-'}`) };
    if (during.length) findings.push(`${during.length} hand(s) started during the synchronized break: ${result.break.handsStartedDuringBreak.slice(0, 6).join(' ')}`);
    if (l0 && l1 && since() > breakTo) {
      if (l1.level !== l0.level && !(l0.nextBlindAt && l0.nextBlindAt - started <= breakFrom)) findings.push(`the blind level moved from ${l0.level} to ${l1.level} across the break`);
      const leftBefore = l0.nextBlindAt ? (l0.breakUntil ? l0.firstNextBlindAt : l0.nextBlindAt) - started - breakFrom : null, leftAfter = l1.nextBlindAt ? l1.nextBlindAt - started - breakTo : null;
      if (l1.level === l0.level && leftBefore != null && leftAfter != null && leftBefore - leftAfter > 15_000)
        findings.push(`the level clock lost ${Math.round((leftBefore - leftAfter) / 1000)}s across the break (${Math.round(leftBefore / 1000)}s left before, ${Math.round(leftAfter / 1000)}s after)`);
      const waitsAfter = Object.values(firstAfter);
      if (tablesAtBreak && waitsAfter.length < tablesAtBreak) findings.push(`only ${waitsAfter.length} of ${tablesAtBreak} tables dealt again after the break`);
      if (waitsAfter.some(ms => ms > 15_000)) findings.push(`a table resumed ${Math.round(Math.max(...waitsAfter) / 1000)}s after the break ended`);
    } else notes.push('the run ended before the break did');
  }
  result.timeline = live.map(s => `${(s.at / 1000).toFixed(1)}s:${s.left}@${sizes(s).join('/')}${s.h4h ? ' h4h' : ''}`);
  result.hands = Object.fromEntries([...hands].map(([table, list]) => [short(table), list.map(h => `#${h.handNo} ${(h.start / 1000).toFixed(1)}-${h.end == null ? '?' : (h.end / 1000).toFixed(1)} n${h.players}${h.h4h ? ' h4h' : ''}`)]));
} catch (err) {
  findings.push('audit aborted: ' + (err.stack || err.message));
} finally {
  await Promise.all(sockets.map(s => s.close().catch(() => {})));
  db.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
}
result.findings = findings;
if (process.env.AUDIT_OUT) fs.writeFileSync(process.env.AUDIT_OUT, JSON.stringify(result, null, 1));
const { timeline, hands: handLog, stuck, ...brief } = result;
console.log(JSON.stringify(brief));
process.exit(findings.length ? 1 : 0);
