// SPDX-License-Identifier: AGPL-3.0-only
// Large-field audit of one seeded GG-curve catalog event on an isolated real server.
// Funded test accounts register over HTTP and play a deterministic mixed policy (shove / call /
// fold derived from player id + hand number) over WebSockets, so several tables reach the bubble.
// The run then reconciles finishing places, the payout table, bounty money and table sizes.
//
//   node research/tournament-audit/gg-large-field.mjs gg-bounty-hunters-pko 100
//
// Env: AUDIT_DEADLINE_MS (230000), AUDIT_SHOVE_AFTER_MS (55% of the deadline: everyone shoves
// from then on so the run ends), AUDIT_SHOVE (0.14: share of hands a player shoves while more than
// nine are left), AUDIT_OUT (JSON report path), AUDIT_SURVIVAL_CUTOFF_S (70: how long after the
// start a Time-Limited Survival event reaches its cutoff).
// Exit code 0: completed and reconciled. 1: a check failed (see "findings").
import './audit-clock.cjs';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';
import { ggBuyinSplit, ggPayoutTable } from '../../app/server/gg-tournament-rules.js';

const event = process.argv[2];
const players = Number(process.argv[3]) || 60;
const DEADLINE_MS = Number(process.env.AUDIT_DEADLINE_MS) || 230_000;
const SHOVE_AFTER_MS = Number(process.env.AUDIT_SHOVE_AFTER_MS) || Math.round(DEADLINE_MS * 0.55);
const SURVIVAL_CUTOFF_S = Number(process.env.AUDIT_SURVIVAL_CUTOFF_S) || 70;
const SHOVE_RATE = Number(process.env.AUDIT_SHOVE) || 0.14;
const FUNDS_CENTS = 100_000 * 100;
const PRIZE_KINDS = ['tourney_payout', 'tourney_win', 'tourney_deal'];
const BOUNTY_KINDS = ['bounty', 'tourney_bounty', 'pko_winner_bounty', 'mystery_bounty'];
// Busts keep shifting table sizes, so a short spell two seats apart is normal; a long one is not.
const IMBALANCE_SUSPECT_MS = 40_000;
const FINAL_TABLE_SUSPECT_MS = 20_000;
if (!event) { console.error('usage: gg-large-field.mjs <event-id> [players]'); process.exit(2); }

/** Deterministic value in [0,1) from the player, the hand and a salt (FNV-1a). */
function roll(...parts) {
  let h = 0x811c9dc5;
  for (const ch of parts.join(':')) { h ^= ch.charCodeAt(0); h = Math.imul(h, 0x01000193); }
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
  return (h >>> 0) / 0x100000000;
}

/** One mood per player and hand: shove, call anything, or check/fold. */
function decide(id, st, me, shoveAll) {
  if (shoveAll) return 'allin';
  const toCall = Math.max(0, Number(st.currentBet) - Number(me.bet || 0));
  const left = Number(st.tournament?.playersLeft) || 99;
  // Tighten up one or two places off the money, so the bubble lasts several hands on several tables.
  const nearBubble = [1, 2].includes(Number(st.tournament?.bubbleLeft));
  const shove = left <= 3 ? 0.6 : left <= 9 ? Math.max(0.25, SHOVE_RATE) : nearBubble ? SHOVE_RATE * 0.3 : SHOVE_RATE;
  const mood = roll(id, st.handNo, 'mood');
  if (mood < shove) return 'allin';
  if (mood < shove + 0.2) return toCall > 0 ? 'call' : 'check';
  return toCall > 0 ? 'fold' : 'check';
}

const auditClock = '--require ' + JSON.stringify(fileURLToPath(new URL('./audit-clock.cjs', import.meta.url)));
const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '1000',
  NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') } });
const db = new DatabaseSync(srv.dataDir + '/ggpoker.db');
db.exec('PRAGMA busy_timeout = 5000');
const api = '/api/tournaments/' + event;
const sockets = [], errors = [], staleErrors = [], findings = [], notes = [];
const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(event)?.status;
const lastFrame = new Map(); // tableId -> compact last state
const tableMax = new Map(); // tableId -> { seats, max }
const samples = []; // lobby timeline
const picks = [];
let result = { event, players };
let lastHand = 0, actions = { allin: 0, call: 0, check: 0, fold: 0 };
try {
  const seeded = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
  if (!seeded) throw new Error('Unknown catalog event ' + event);
  const seatsPerTable = Number(seeded.seats_per_table) || 6;
  const finalSeats = Math.max(seatsPerTable, Number(seeded.final_table_seats) || 0);
  const entrants = [];
  for (let i = 0; i < players; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `lfaudit_${i}`, nick: `Field${i}`, password: 'fixture-password-11' } });
    if (r.status !== 200) throw new Error('register account: ' + JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS_CENTS, r.data.user.id);
    const reg = await srv.post(api + '/register', { token: r.data.token });
    if (reg.status !== 200) throw new Error(`register entry ${i}: ${reg.status} ${JSON.stringify(reg.data)}`);
    entrants.push({ id: r.data.user.id, token: r.data.token });
  }
  const ids = new Set(entrants.map(e => e.id));

  let started = 0;
  for (const e of entrants) {
    const sock = srv.socket(e.token); sockets.push(sock); await sock.opened;
    const acted = new Set(); e.assigned = null; e.sock = sock;
    const picked = new Set();
    sock.ws.on('message', raw => {
      const m = JSON.parse(raw);
      if (m.type === 'error') { (m.stale ? staleErrors : errors).push(m.error); return; }
      if (m.type === 'table_move') { e.assigned = m.tableId; sock.send({ type: 'join_table', tableId: m.tableId }); return; }
      const st = m.state;
      if (m.type !== 'state' || !st?.tournament || st.id !== e.assigned) return;
      lastHand = Math.max(lastHand, Number(st.handNo) || 0);
      const seated = st.players.filter(p => !p.empty);
      const seen = tableMax.get(st.id) || { seats: st.seats, max: 0 };
      seen.max = Math.max(seen.max, seated.length); seen.seats = Math.max(seen.seats, st.seats);
      tableMax.set(st.id, seen);
      if (seated.length > st.seats || st.players.length > st.seats)
        findings.push(`table ${st.id} showed ${seated.length} players on ${st.seats} seats (hand ${st.handNo})`);
      if (new Set(seated.map(p => p.id)).size !== seated.length) findings.push(`table ${st.id} seated one player twice (hand ${st.handNo})`);
      lastFrame.set(st.id, { at: Date.now() - started, handNo: st.handNo, street: st.street, actor: st.actor, seats: st.seats,
        players: seated.map(p => ({ id: p.id, seat: p.seat, stack: p.stack, sittingOut: !!p.sittingOut, allIn: !!p.allIn, folded: !!p.folded })),
        t: { playersLeft: st.tournament.playersLeft, tables: st.tournament.tables, handForHand: st.tournament.handForHand, bubbleLeft: st.tournament.bubbleLeft,
          level: st.tournament.level, breakUntil: st.tournament.breakUntil, fft: st.tournament.fft ? { seatPickActive: st.tournament.fft.seatPickActive, queue: st.tournament.fft.pickQueue?.length } : null,
          mysteryItmUnlocked: st.tournament.mysteryItmUnlocked, winner: st.tournament.winner } });
      const me = seated.find(p => p.id === e.id);
      if (!me) return;
      if (me.sittingOut && !e.satBack) { e.satBack = true; sock.send({ type: 'sit_out', tableId: st.id, value: false }); setTimeout(() => { e.satBack = false; }, 2000); }
      // Featured Final Table: pick a seat on our turn (half keep their seat, half ask for the next one).
      const fft = st.tournament.fft;
      if (fft?.seatPickActive && fft.pickQueue?.[0]?.id === e.id && !picked.has(fft.pickQueue.length)) {
        picked.add(fft.pickQueue.length);
        const want = roll(e.id, 'seat') < 0.5 ? me.seat : (me.seat + 1) % st.seats;
        srv.post(api + '/pick-seat', { token: e.token, body: { seat: want } }).then(async first => {
          let res = first;
          if (res.status !== 200 && want !== me.seat) res = await srv.post(api + '/pick-seat', { token: e.token, body: { seat: me.seat } });
          picks.push({ id: e.id, from: me.seat, want, status: res.status, error: res.data?.error, at: Date.now() - started });
        }).catch(err => picks.push({ id: e.id, error: err.message }));
      }
      const key = [st.id, st.handNo, st.turnNo].join(':');
      if (st.actor === e.id && !acted.has(key)) {
        acted.add(key);
        const action = decide(e.id, st, me, Date.now() - started > SHOVE_AFTER_MS);
        actions[action]++;
        sock.send({ type: 'action', action, tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
      }
    });
  }

  // Start now with registration closed, so the field and the payout table are final. A
  // Time-Limited Survival event starts late enough for its cutoff to fall inside the run.
  const limitMin = Number(seeded.time_limit_min) || 0;
  const startedAgoMs = limitMin > 0 ? Math.max(5000, limitMin * 60_000 - SURVIVAL_CUTOFF_S * 1000) : 5000;
  db.prepare('UPDATE tournaments SET start_at=?, late_reg=0 WHERE id=?').run(new Date(Date.now() - startedAgoMs).toISOString(), event);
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

  // Lobby timeline: table sizes, players left, bubble and final-table state.
  let polling = true;
  const poller = (async () => {
    while (polling) {
      try {
        const d = (await srv.get(api)).data;
        if (d && Array.isArray(d.tables)) samples.push({ at: Date.now() - started, left: d.playersLeft, status: d.tournament?.status,
          tables: d.tables.map(t => ({ index: t.index, players: t.players, seats: t.seats })), h4h: !!d.handForHand,
          paid: d.placesPaid, pool: d.prizePool, payoutSum: (d.payouts || []).reduce((s, p) => s + (p.amount || 0), 0),
          fft: d.fft ? !!d.fft.seatPickActive : null, mystery: d.mysteryPool ? d.mysteryPool.remainingCount : null });
      } catch { /* the next sample retries */ }
      await sleep(1000);
    }
  })();
  while (Date.now() - started < DEADLINE_MS && status() !== 'completed') await sleep(250);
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
  const collected = -sum(['tourney_buyin']);
  const split = ggBuyinSplit(final);
  const negative = db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n;
  result = { ...result, status: final.status, mode: final.mode, variant: final.bounty_variant || '', seatsPerTable, finalSeats,
    hands: lastHand, seconds: Math.round((Date.now() - started) / 1000), actions, entrantsColumn: final.entrants, entries, collected,
    fees: entries * split.fee, publishedPool, prizes, bounties, byKind, errors: [...new Set(errors)], staleErrors: staleErrors.length, notes };
  const completed = final.status === 'completed';

  if (!completed) {
    // Keep the stuck room for diagnosis: flights, stacks, the finished list and the last frames seen.
    const saved = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state;
    const room = saved ? JSON.parse(saved) : null;
    result.stuck = { lastSample: samples.at(-1), lastFrames: Object.fromEntries(lastFrame),
      room: room && { savedAgoMs: Date.now() - room.savedAt, level: room.level, finalTable: room.finalTable, roundDue: room.roundDue, finished: room.finished?.length,
        mysteryItmUnlocked: room.mysteryItmUnlocked, winner: room.winner,
        flights: room.flights?.map(f => ({ id: f.id, handNo: f.handNo, players: f.players.map(p => ({ id: p.id, seat: p.seat, stack: p.stack, away: p.away, sittingOut: p.sittingOut })) })) } };
    findings.push(`did not complete within ${DEADLINE_MS / 1000}s (status ${final.status}, last hand ${lastHand}, players left ${samples.at(-1)?.left})`);
  }

  // 2. One finishing place per entrant, 1..N without gaps or duplicates.
  const placeOf = new Map(); const dupes = [];
  for (const x of tx.filter(r => r.kind === 'tourney_win' || r.kind === 'tourney_payout')) {
    const place = x.kind === 'tourney_win' ? 1 : Number(String(x.memo || '').match(/finished (\d+)(?:st|nd|rd|th)$/)?.[1]);
    if (!Number.isInteger(place)) { notes.push(`prize row ${x.id} has no place: ${x.memo}`); continue; }
    if (placeOf.has(x.user_id)) dupes.push(x.user_id);
    placeOf.set(x.user_id, { place, amount: x.amount, kind: x.kind });
  }
  const fieldSize = entrants.length;
  if (completed) {
    const missing = entrants.filter(e => !placeOf.has(e.id)).map(e => e.id);
    const taken = new Map();
    for (const [id, p] of placeOf) taken.set(p.place, [...(taken.get(p.place) || []), id]);
    const gaps = Array.from({ length: fieldSize }, (_, i) => i + 1).filter(p => !taken.has(p));
    const shared = [...taken].filter(([, who]) => who.length > 1).map(([p, who]) => `${p}:${who.join('/')}`);
    result.places = { ranked: placeOf.size, missing, gaps, shared, dupes };
    if (missing.length) findings.push(`${missing.length} entrant(s) have no finishing place: ${missing.slice(0, 8).join(',')}`);
    if (dupes.length) findings.push(`${dupes.length} entrant(s) were ranked twice: ${dupes.slice(0, 8).join(',')}`);
    if (gaps.length) findings.push(`places never awarded: ${gaps.slice(0, 12).join(',')}`);
    if (shared.length) findings.push(`places awarded twice: ${shared.slice(0, 8).join(' ')}`);
    if (detail?.players && detail.players.length !== fieldSize) findings.push(`completed lobby lists ${detail.players.length} of ${fieldSize} results`);

    // 3. Prizes by place equal ggPayoutTable(entrants, pool) and sum to the published pool.
    // A Time-Limited Survival cutoff rolls the eliminated players' bounties into the prize pool.
    const rolled = limitMin > 0 ? prizes - publishedPool : 0;
    const table = ggPayoutTable(fieldSize, publishedPool + Math.max(0, rolled), { mode: final.mode });
    const wrong = [];
    for (const [id, p] of placeOf) {
      const want = table.find(r => r.place === p.place)?.amount || 0;
      if (want !== p.amount) wrong.push({ id, place: p.place, paid: p.amount, want });
    }
    result.payoutTable = { paidPlaces: table.length, first: table[0]?.amount, minCash: table.at(-1)?.amount, wrong: wrong.sort((a, b) => a.place - b.place) };
    if (rolled) result.payoutTable.rolledBounties = rolled;
    if (wrong.length) findings.push(`${wrong.length} placement prize(s) differ from ggPayoutTable(${fieldSize}, ${publishedPool + Math.max(0, rolled)}): ` +
      wrong.slice(0, 6).map(w => `place ${w.place} paid ${w.paid} want ${w.want}`).join('; '));
    if (prizes !== publishedPool) findings.push(`placement prizes ${prizes} differ from the published pool ${publishedPool}`);
    if (!tx.some(x => x.kind === 'tourney_win')) findings.push('no winner prize entry');

    // 4. Bounty money.
    const funded = entries * split.bountyShare;
    const paidPlaces = table.length;
    if (final.mode === 'BOUNTY') {
      const knocked = new Set(tx.filter(x => x.kind === 'bounty').map(x => Number(String(x.reference || '').split(':').at(-2))));
      const lost = [...placeOf].filter(([id, p]) => p.place > 1 && !knocked.has(id)).map(([id, p]) => ({ id, place: p.place }));
      result.bounty = { funded, credited: bounties, rolledIntoPrizePool: rolled, difference: bounties + rolled - funded, knockoutsPaid: knocked.size, bustsWithoutBounty: lost.sort((a, b) => a.place - b.place) };
      if (bounties + rolled !== funded) findings.push(`bounty credits ${bounties} differ from the funded bounty pool ${funded} (${entries} x ${split.bountyShare}); ${lost.length} bust(s) paid no bounty`);
    } else if (final.mode === 'MYSTERY') {
      const draws = tx.filter(x => x.kind === 'mystery_bounty').map(x => ({ amount: x.amount, busted: Number(String(x.reference || '').split(':').at(-1)), winner: x.user_id }));
      const bustedPaid = new Set(draws.map(d => d.busted));
      const early = [...bustedPaid].filter(id => (placeOf.get(id)?.place || 0) > paidPlaces).map(id => ({ id, place: placeOf.get(id)?.place }));
      const dry = [...placeOf].filter(([id, p]) => p.place > 1 && p.place <= paidPlaces && !bustedPaid.has(id)).map(([id, p]) => ({ id, place: p.place }));
      result.bounty = { funded, credited: bounties, difference: bounties - funded, envelopes: draws.length, paidPlaces,
        paidBeforeTheMoney: early, inTheMoneyBustsWithoutEnvelope: dry.sort((a, b) => a.place - b.place) };
      if (bounties !== funded) findings.push(`mystery envelope credits ${bounties} differ from the funded pool ${funded}`);
      if (early.length) findings.push(`${early.length} envelope(s) paid for a knockout outside the money: places ${early.map(e => e.place).join(',')}`);
      if (dry.length) findings.push(`${dry.length} in-the-money knockout(s) paid no envelope: places ${dry.map(e => e.place).join(',')}`);
    } else if (bounties) findings.push(`a non-bounty event credited ${bounties} in bounties`);
    result.house = { collectedNetOfFees: collected - entries * split.fee, paidOut: prizes + bounties, overlay: prizes + bounties - (collected - entries * split.fee) };
  }

  // Every wallet moved by exactly its ledger rows (balance in cents, Play Money rows in chips).
  const drift = [];
  for (const e of entrants) {
    const balance = db.prepare('SELECT balance FROM users WHERE id=?').get(e.id).balance;
    const moved = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE user_id=? AND currency='PLAY'").get(e.id).n;
    if (balance !== FUNDS_CENTS + moved * 100) drift.push({ id: e.id, balance, expected: FUNDS_CENTS + moved * 100 });
  }
  if (drift.length) findings.push(`${drift.length} wallet(s) differ from their ledger: ` + JSON.stringify(drift.slice(0, 3)));
  const moved = tx.filter(x => x.amount !== 0);
  if (moved.some(x => !['PLAY', 'TICKET'].includes(x.currency))) findings.push('a non-Play-Money ledger entry was written: ' + [...new Set(moved.map(x => x.currency))].join(','));
  if (tx.some(x => !ids.has(x.user_id))) findings.push('a ledger entry names a non-entrant');
  if (negative) findings.push(`${negative} account(s) ended with a negative balance`);
  if (result.errors.length) findings.push('socket errors: ' + result.errors.slice(0, 5).join(' | '));

  // 5. Tables: capacity, balance, consolidation and the final table.
  const live = samples.filter(s => s.status === 'running' && s.tables.length);
  const over = live.flatMap(s => s.tables.filter(t => t.players > t.seats).map(t => ({ at: s.at, ...t })));
  const streak = (bad) => { let best = { ms: 0 }, from = null;
    for (const s of live) { if (bad(s)) { from ??= s; if (s.at - from.at > best.ms) best = { ms: s.at - from.at, from: from.at, first: from, sample: s }; } else from = null; }
    return best; };
  const sizes = s => s.tables.map(t => t.players);
  const imbalance = streak(s => s.tables.length > 1 && Math.max(...sizes(s)) - Math.min(...sizes(s)) >= 2);
  const spare = streak(s => s.tables.length > 1 && s.left > finalSeats && s.tables.length > Math.ceil(s.left / seatsPerTable));
  const lateFinal = streak(s => s.tables.length > 1 && s.left > 0 && s.left <= finalSeats);
  const finalForm = live.find(s => s.tables.length === 1 && s.left > 1);
  const bubble = live.filter(s => s.paid > 0 && s.left === s.paid + 1);
  const poolDrift = live.filter(s => s.pool !== s.payoutSum).length;
  result.tables = { opened: tableMax.size, maxTablesLive: Math.max(0, ...live.map(s => s.tables.length)), seatMaxSeen: Math.max(0, ...[...tableMax.values()].map(t => t.max)),
    overCapacity: over.slice(0, 5), startSizes: live[0] && sizes(live[0]), longestImbalanceMs: imbalance.ms, imbalanceExample: imbalance.sample && { at: imbalance.sample.at, sizes: sizes(imbalance.sample) },
    longestSpareTableMs: spare.ms, spareExample: spare.sample && { at: spare.sample.at, left: spare.sample.left, sizes: sizes(spare.sample) },
    finalTableAt: finalForm && { at: finalForm.at, players: finalForm.left, seats: finalForm.tables[0].seats }, finalTableLateMs: lateFinal.ms,
    bubbleSamples: bubble.length, tablesAtBubble: bubble[0]?.tables.length ?? null, handForHandSamples: live.filter(s => s.h4h).length,
    lobbyPoolVsPayoutSumMismatchSamples: poolDrift, fftPicks: picks.length ? { total: picks.length, ok: picks.filter(p => p.status === 200).length, failed: picks.filter(p => p.status !== 200).slice(0, 4) } : null };
  if (over.length) findings.push(`${over.length} lobby sample(s) show a table over its seat count: ` + JSON.stringify(over[0]));
  if ([...tableMax.values()].some(t => t.max > t.seats)) findings.push('a state frame showed a table over its seat count');
  if (imbalance.ms >= IMBALANCE_SUSPECT_MS) findings.push(`flights stayed unbalanced for ${Math.round(imbalance.ms / 1000)}s (sizes ${sizes(imbalance.sample).join('/')} at ${Math.round(imbalance.sample.at / 1000)}s)`);
  if (lateFinal.ms >= FINAL_TABLE_SUSPECT_MS) findings.push(`the last ${lateFinal.first.left} players (down to ${lateFinal.sample.left}) stayed on ${lateFinal.first.tables.length}-${lateFinal.sample.tables.length} tables for ${Math.round(lateFinal.ms / 1000)}s instead of forming the ${finalSeats}-seat final table`);
  if (finalForm && finalForm.left > finalSeats) findings.push(`one table held ${finalForm.left} players, above the final-table size ${finalSeats}`);
  if (poolDrift) notes.push(`${poolDrift} lobby sample(s) published a prizePool that differs from the sum of the payouts beside it`);
  result.timeline = live.map(s => `${Math.round(s.at / 1000)}s:${s.left}@${sizes(s).join('/')}${s.h4h ? ' h4h' : ''}`);
} catch (err) {
  findings.push('audit aborted: ' + (err.stack || err.message));
} finally {
  await Promise.all(sockets.map(s => s.close().catch(() => {})));
  db.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
}
result.findings = findings;
if (process.env.AUDIT_OUT) fs.writeFileSync(process.env.AUDIT_OUT, JSON.stringify(result, null, 1));
const { timeline, stuck, ...brief } = result;
console.log(JSON.stringify(brief));
process.exit(findings.length ? 1 : 0);
