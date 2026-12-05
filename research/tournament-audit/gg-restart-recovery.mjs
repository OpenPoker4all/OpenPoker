// SPDX-License-Identifier: AGPL-3.0-only
// Server restart recovery of the seeded GG-curve events, driven on an isolated real server.
// Each scenario plays part of an event, stops the server (SIGKILL = crash on the last saved
// snapshot, SIGTERM = graceful shutdown that voids live hands), starts it again on the same
// data directory, reconnects the players and plays to the end, then reconciles the ledger.
//
//   node research/tournament-audit/gg-restart-recovery.mjs <scenario>
//   scenarios: pko | ocean-replay | mystery | phoenix | nstack | masters | shootout | survival | survival-replay | deal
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
const ENV = { GGPOKER_TOURNEY_SCHEDULER_MS: '1000', NODE_OPTIONS: [process.env.NODE_OPTIONS, auditClock].filter(Boolean).join(' ') };
const checks = [], serverErrors = [], players = [], facts = { restarts: [] };
let srv, db, event, tables = new Map(), issued = 0, autoPick = false;
const handLog = [];
// A finer record of table states while `tracing` is on, for a hand that needs explaining.
let tracing = false;
const traceLog = [];

const t0 = Date.now();
const log = (...a) => { if (process.env.RESTART_AUDIT_LOG) console.error(`[${((Date.now() - t0) / 1000).toFixed(1)}s]`, ...a); };
const check = (name, pass, detail) => { checks.push({ name, pass: !!pass, ...(detail !== undefined ? { detail } : {}) }); if (!pass) log('FAIL', name, JSON.stringify(detail ?? null).slice(0, 400)); return !!pass; };
const live = st => !!st && !['idle', 'ended'].includes(st.street);
const mine = p => p.state?.players.find(x => x.id === p.id) || null;
const row = () => db.prepare('SELECT * FROM tournaments WHERE id=?').get(event);
const api = () => '/api/tournaments/' + event;
const msg = r => (typeof r.data === 'object' ? r.data?.error : String(r.data)) || '';
const ledger = () => db.prepare('SELECT id, user_id, kind, amount, currency, reference FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
const sumOf = (tx, kinds) => tx.filter(x => kinds.includes(x.kind)).reduce((s, x) => s + x.amount, 0);
const savedRoom = () => { const s = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state; return s ? JSON.parse(s) : null; };
const setPolicy = policy => { for (const p of players) p.policy = policy; };
const aliveCount = () => players.filter(p => { const me = mine(p); return me && (me.stack + (me.totalBet || 0) > 0 || live(p.state)); }).length;
const anyLive = () => players.some(p => mine(p) && live(p.state));
async function until(fn, ms, step = 100) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (await fn()) return true; await sleep(step); }
  return false;
}

/** Close every open socket once: a socket closed at an earlier stop never emits 'close' again. */
async function closeSockets() {
  const open = players.filter(p => p.sock);
  await Promise.all(open.map(p => Promise.race([p.sock.close().catch(() => {}), sleep(1500)])));
  for (const p of open) p.sock = null;
}

async function boot(dataDir) {
  srv = await startServer({ ...(dataDir ? { dataDir } : {}), env: ENV });
  srv.child.stderr.on('data', d => { serverErrors.push(String(d).trim().slice(0, 300)); log('server stderr', String(d).trim().slice(0, 300)); });
  if (!db) { db = new DatabaseSync(srv.dataDir + '/ggpoker.db'); db.exec('PRAGMA busy_timeout = 5000'); }
}

async function attach(p) {
  // A crash can restore an older hand number, so turn keys from before the stop are not reused.
  p.sock = srv.socket(p.token); p.tableId = null; p.state = null; p.acted = new Set();
  await p.sock.opened;
  p.sock.ws.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.type === 'error') { p.errors.push(m.error); return; }
    if (m.type === 'table_move') { p.tableId = m.tableId; p.sock.send({ type: 'join_table', tableId: m.tableId }); return; }
    const st = m.state;
    if (m.type !== 'state' || !st?.tournament) return;
    tables.set(st.id, st);
    if (tracing && traceLog.length < 90) {
      const row = [st.id.slice(-12), st.handNo, st.street, st.pot, st.actor, st.tournament?.level, st.tournament?.fft?.seatPickActive ? 'pick' : '',
        st.players.map(x => [x.id, x.stack, x.bet || 0, x.totalBet || 0, (x.inHand ? 'h' : '') + (x.folded ? 'f' : '') + (x.sittingOut ? 's' : '') + (x.away ? 'a' : '') + (x.allIn ? '!' : '')])];
      const text = JSON.stringify(row);
      if (traceLog.at(-1) !== text) traceLog.push(text);
    }
    // The last hands as the players saw them end, for a chip count that does not add up.
    if (!live(st)) {
      const key = [st.id, st.handNo, st.street].join(':');
      if (handLog.at(-1)?.[0] !== key) { handLog.push([key, st.tournament?.level, st.sb, st.bb, st.ante, st.pot, st.players.map(x => [x.id, x.stack, x.totalBet || 0])]); if (handLog.length > 14) handLog.shift(); }
    }
    if (st.id !== p.tableId) return;
    p.state = st;
    const key = [st.id, st.handNo, st.turnNo].join(':');
    if (st.actor !== p.id || p.acted.has(key) || p.policy === 'hold') return;
    p.acted.add(key);
    const top = Math.max(...st.players.map(x => x.bet || 0));
    const action = p.policy === 'allin' ? 'allin' : top > (mine(p)?.bet || 0) ? 'fold' : 'check';
    p.sock.send({ type: 'action', action, tableId: st.id, handNo: st.handNo, turnNo: st.turnNo });
  });
}

async function play(p, attempts = 40) {
  let r;
  for (let attempt = 0; attempt < attempts; attempt++) {
    r = await srv.post(api() + '/play', { token: p.token });
    if (r.status === 200) break;
    await sleep(250);
  }
  if (r.status === 200) { p.tableId = r.data.tableId; p.sock.send({ type: 'join_table', tableId: p.tableId }); }
  return r;
}

/** Register `n` funded accounts, apply the run's schedule to the isolated row, seat everyone. */
async function field(id, n, tweak = () => ({})) {
  event = id;
  await boot();
  for (let i = 0; i < n; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `ggrestart_${i}`, nick: `Restart${i}`, password: 'fixture-password-11' } });
    if (r.status !== 200) throw new Error('account: ' + JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=? WHERE id=?').run(FUNDS * 100, r.data.user.id);
    const reg = await srv.post(api() + '/register', { token: r.data.token });
    if (reg.status !== 200) throw new Error(`entry ${i}: ${reg.status} ${JSON.stringify(reg.data)}`);
    players.push({ i, id: r.data.user.id, token: r.data.token, policy: 'fold', tableId: null, state: null, acted: new Set(), errors: [] });
  }
  const set = { start_at: new Date(Date.now() - 5000).toISOString(), late_reg: 0, ...tweak(row()) };
  const cols = Object.keys(set);
  db.prepare(`UPDATE tournaments SET ${cols.map(c => c + '=?').join(',')} WHERE id=?`).run(...cols.map(c => set[c]), event);
  for (const p of players) { await attach(p); const r = await play(p); if (r.status !== 200) throw new Error(`play ${p.i}: ${r.status} ${msg(r)}`); }
  await until(() => players.every(p => mine(p)), 8000);
  const t = row();
  // Chips issued at the start: every stack on a table plus N-Stack reserves still held.
  await until(() => roomSeated(savedRoom()).length === n, 3000);
  issued = roomChips(savedRoom(), t) || n * t.starting_stack * (t.n_stacks || 1);
  facts.issuedAtStart = issued; facts.entries = n;
  log('seated', n, 'issued', issued);
  return t;
}

const roomChips = (room, t) => (room?.flights || []).reduce((s, f) => s + f.players.reduce((q, x) => q + (x.stack || 0) + (x.pendingChips || 0) + (x.reserveStacks || 0) * t.starting_stack, 0), 0);
const roomSeated = room => (room?.flights || []).flatMap(f => f.players.filter(x => !x.isBot));

/** Featured final table: finalists confirm a seat so play starts without the pick clock. */
async function confirmSeats() {
  for (const p of players) {
    if (!mine(p)) continue;
    for (let seat = 0; seat < 9; seat++) {
      const r = await srv.post(api() + '/pick-seat', { token: p.token, body: { seat } }).catch(() => ({ status: 0, data: {} }));
      if (r.status === 200 || /turn|not active|completed|not seated|final/i.test(msg(r))) break;
    }
  }
}
const picker = setInterval(() => { if (autoPick && srv) confirmSeats().catch(() => {}); }, 1500);
picker.unref();

/**
 * Stop the server and start it again on the same data. `mid` holds every bot so a hand is
 * live at the stop; otherwise the stop waits for a moment with no live hand at any table.
 */
async function restart(label, { signal = 'SIGKILL', mid = false, now = false, after = 'allin', extra = null, paused = false, breakEndsAt = 0, stallMs = 45_000 } = {}) {
  const t = row();
  setPolicy(mid ? 'hold' : 'fold');
  // Between hands: wait past the server's snapshot debounce, with still no hand live anywhere.
  const settleMs = Number(process.env.RESTART_SETTLE_MS ?? 700);
  // A table that has just knocked someone out still owes its post-hand tick (ranking, bounty,
  // clearing the seat). A crash inside that pause is the documented open case where the unpaid
  // part of the bounty goes to the champion, so "between hands" waits for the seat to be cleared.
  const settling = () => players.some(p => { const me = mine(p); return me && me.stack + (me.totalBet || 0) > 0 && p.state.players.some(x => x.stack + (x.totalBet || 0) <= 0); });
  const quiet = async () => { if (anyLive() || settling()) return false; await sleep(settleMs); return !anyLive() && !settling(); };
  const reached = now ? true : mid ? await until(anyLive, 20_000, 20) : await until(quiet, 30_000, 20);
  const liveTables = [...new Set(players.filter(p => mine(p) && live(p.state)).map(p => p.tableId))];
  // Bets count only while the hand is live: once it is over they are in the winner's stack, and
  // a player who lost everything still shows them until the seat is cleared.
  const viewAlive = players.filter(p => { const me = mine(p); return me && me.stack + (live(p.state) ? me.totalBet || 0 : 0) > 0; }).map(p => p.id).sort((a, b) => a - b);
  const picking = autoPick; autoPick = false;
  await closeSockets();
  await srv.stop(signal);
  const room = savedRoom(), txStop = ledger(), stopRow = row();
  const finishedIds = [...new Set((room?.finished || []).map(x => x.id))];
  // A player knocked out in the last hand keeps the seat, with no chips, until the table's
  // post-hand tick clears it, ranks the player where the room has not yet, and pays the bounty.
  // A room saved in between still lists that seat: it is a player who is out, not a seated one.
  // After a crash there the tick runs again on the restored room, which saved who won each
  // waiting knockout; only a bounty whose winners it cannot find is kept for the champion.
  const awaitingTick = roomSeated(room).filter(x => (x.stack || 0) + (x.pendingChips || 0) + (x.reserveStacks || 0) <= 0);
  const seated = roomSeated(room).filter(x => !awaitingTick.includes(x)), seatedIds = seated.map(x => x.id).sort((a, b) => a - b);
  const outIds = [...new Set([...finishedIds, ...awaitingTick.map(x => x.id)])];
  if (stopRow.status === 'completed') {
    // All-in play ended the event before the stop landed: there is no running room to restore.
    facts.restarts.push({ label, signal, endedBeforeStop: true });
    await boot(srv.dataDir);
    autoPick = picking;
    return { room: null, note: null };
  }
  const note = { label, signal, mid, conditionReached: reached, liveTablesAtStop: liveTables.length, status: stopRow.status, seated: seatedIds.length,
    finished: finishedIds.length, chips: roomChips(room, t), issued, level: room?.level, finalTable: room?.finalTable, viewAlive: viewAlive.length,
    extraPool: stopRow.extra_prize_pool, snapshotAgeMs: room?.savedAt ? Date.now() - room.savedAt : null };
  note.finishedIds = (room?.finished || []).map(x => [x.id, x.place]);
  note.awaitingTick = awaitingTick.map(x => x.id);
  note.keptForChampion = Number(room?.unclaimedBounty) || 0;
  note.bountyRows = txStop.filter(x => BOUNTY_KINDS.includes(x.kind)).map(x => [x.user_id, x.amount, String(x.reference).split(':')[2]]);
  facts.restarts.push(note);
  log('stopped', JSON.stringify(note));
  check(`${label}: a snapshot was saved`, !!room, { status: stopRow.status });
  if (!room) { await boot(srv.dataDir); return { room, note }; }
  check(`${label}: every entry is seated or finished exactly once`, seatedIds.length + outIds.length === players.length && !seatedIds.some(id => outIds.includes(id)),
    { seated: seatedIds.length, finished: finishedIds.length, awaitingTick: awaitingTick.length, entries: players.length, both: seatedIds.filter(id => outIds.includes(id)) });
  // A shootout final restarts every finalist on a fresh stack, so its chip total is not the entries'.
  if (t.mode !== 'SHOOTOUT') check(`${label}: chips in the snapshot equal the chips issued`, note.chips === issued, { snapshot: note.chips, issued,
    room: (room.flights || []).map(f => ({ handNo: f.handNo, players: f.players.map(x => [x.id, x.stack, x.pendingChips || 0]), handStartStack: f.handStartStack })),
    seenAtStop: players.filter(p => mine(p)).map(p => [p.id, mine(p).stack, mine(p).totalBet || 0, p.state.street, p.state.handNo, p.state.pot]), lastHands: handLog,
    trace: traceLog.map(x => JSON.parse(x)) });
  const paidOut = txStop.filter(x => ['tourney_payout', 'tourney_win'].includes(x.kind)).map(x => x.user_id);
  check(`${label}: nobody already paid a placement is still seated`, !seatedIds.some(id => paidOut.includes(id)), { seatedAndPaid: seatedIds.filter(id => paidOut.includes(id)) });
  // An immediate stop can land before the hand that just ended is saved: that hand is then
  // played again from the saved room, like a hand interrupted half-way.
  check(`${label}: the snapshot matches what the players saw`, mid || now || JSON.stringify(seatedIds) === JSON.stringify(viewAlive), { snapshot: seatedIds, seen: viewAlive });
  if (t.bounty_variant === 'pko') {
    const heads = seated.reduce((s, x) => s + (Number(x.bounty) || 0), 0), paid = sumOf(txStop, BOUNTY_KINDS);
    // Still owed for a seat awaiting its tick: its bounty less any cash the tick paid before the
    // stop. Kept for the champion: what an earlier restart could no longer give to a winner.
    const paidFor = id => txStop.filter(x => BOUNTY_KINDS.includes(x.kind) && Number(String(x.reference).split(':')[2]) === id).reduce((s, x) => s + x.amount, 0);
    const owed = awaitingTick.reduce((s, x) => s + Math.max(0, (Number(x.bounty) || 0) - paidFor(x.id)), 0);
    const kept = note.keptForChampion;
    note.heads = heads; note.bountyPaid = paid; note.owedToAwaitingTick = owed;
    // A Survival cutoff moves the eliminated players' bounties into the prize pool.
    const rolled = t.time_limit_min ? Number(stopRow.extra_prize_pool) || 0 : 0;
    check(`${label}: carried heads + paid bounties${rolled ? ' + bounties rolled into the pool' : ''} = entries x bounty`, heads + owed + kept + paid + rolled === players.length * t.bounty,
      { heads, owedToAwaitingTick: owed, keptForChampion: kept, paid, rolled, funded: players.length * t.bounty, perSeat: seated.map(x => [x.id, x.bounty]) });
  }
  if (t.mode === 'MYSTERY') {
    const pool = room.mysteryPool, left = (pool?.envelopes || []).reduce((s, x) => s + x, 0), paid = sumOf(txStop, ['mystery_bounty']);
    note.mystery = { unlocked: !!room.mysteryItmUnlocked, envelopes: pool?.envelopes?.length ?? null, drawn: pool?.drawn?.length ?? null, left, paid };
    if (pool) check(`${label}: undrawn envelopes + paid mystery bounties = entries x bounty`, left + paid === players.length * t.bounty, note.mystery);
    else check(`${label}: no mystery bounty paid before the envelopes exist`, paid === 0, note.mystery);
  }
  if (extra) extra(room, note, txStop);

  await boot(srv.dataDir);
  setPolicy('hold');
  const resumed = [];
  for (const p of players.filter(x => seatedIds.includes(x.id))) { await attach(p); const r = await play(p, 24); resumed.push([p.i, r.status, r.status === 200 ? '' : msg(r)]); }
  check(`${label}: every seated player resumes without registering again`, resumed.every(x => x[1] === 200) && row().status === 'running', { status: row().status, failed: resumed.filter(x => x[1] !== 200) });
  await until(() => players.filter(x => seatedIds.includes(x.id)).every(p => mine(p)), 8000);
  const back = players.filter(p => seatedIds.includes(p.id) && mine(p));
  const want = new Map(seated.map(x => [x.id, (x.stack || 0) + (x.pendingChips || 0)]));
  const got = back.map(p => [p.id, mine(p).stack + (mine(p).totalBet || 0) + (mine(p).pendingChips || 0), want.get(p.id)]);
  note.restoredChips = got.reduce((s, x) => s + x[1], 0);
  check(`${label}: the same players are seated after the restart`, back.length === seatedIds.length, { back: back.length, expected: seatedIds.length });
  // A hand can already be live when the players are back. An ante posted in it is in the pot
  // and in neither the stack nor the bets a player's state shows, so that much may be missing.
  const anteInPot = id => { const st = players.find(p => p.id === id)?.state; return st && live(st) ? (Number(st.ante) || 0) * st.players.length : 0; };
  const same = x => x[1] === x[2] || (x[1] < x[2] && x[2] - x[1] <= anteInPot(x[0]));
  note.shortByAnte = got.filter(x => x[1] !== x[2] && same(x)).map(x => [x[0], x[2] - x[1]]);
  check(`${label}: restored stacks equal the snapshot stacks`, got.every(same), { differing: got.filter(x => !same(x)).slice(0, 12) });
  note.cameBackSittingOut = back.filter(p => mine(p)?.sittingOut || mine(p)?.away).length;
  // The client's "I'm back": a restored seat that was away at the save sits back in.
  for (const p of back) p.sock?.send({ type: 'sit_out', tableId: p.tableId, value: false });
  await sleep(1500);
  note.afterRejoin = back.map(p => { const me = mine(p) || {}; return [p.id, me.stack, me.away ? 'away' : '', me.sittingOut ? 'sitout' : '', me.disconnected ? 'disc' : '', p.state?.street, p.state?.actor === p.id ? 'actor' : '']; });
  log('rejoined', JSON.stringify({ resumed: resumed.filter(x => x[1] !== 200), afterRejoin: note.afterRejoin, errors: [...new Set(players.flatMap(p => p.errors))] }));
  const txBack = ledger();
  const added = txBack.slice(txStop.length).map(x => [x.kind, x.amount, x.user_id]);
  note.ledgerRowsWrittenByRestart = added;
  // The restored room runs the post-hand tick the stop interrupted, so a player whose knockout
  // was waiting for it is ranked and paid now. Nobody else may be paid by a restart.
  const owedTick = awaitingTick.map(x => x.id);
  note.paidByInterruptedTick = added.filter(x => owedTick.includes(x[2]));
  // When that tick was the event's last knockout, the restored room crowns the winner and
  // settles every prize; the final reconciliation below checks those amounts.
  note.endedByInterruptedTick = owedTick.length > 0 && row().status === 'completed';
  check(`${label}: the restart itself pays nothing`, note.endedByInterruptedTick || added.every(x => owedTick.includes(x[2])), added.filter(x => !owedTick.includes(x[2])));
  autoPick = picking;
  setPolicy(after);
  if (paused) return { room, note }; // an open deal proposal rightly holds the next hand
  // The event must keep dealing: a restored room that never starts another hand is stuck.
  const handNow = () => Math.max(0, ...players.filter(p => mine(p)).map(p => p.state.handNo || 0)) + (anyLive() ? 0.5 : 0);
  // A scheduled break is still on: the restored room must not deal until it is over.
  if (breakEndsAt > Date.now()) {
    const savedHand = Math.max(0, ...(room.flights || []).map(f => f.handNo || 0));
    const dealt = () => anyLive() || handNow() > savedHand;
    const dealtInBreak = dealt() || await until(dealt, Math.max(0, breakEndsAt - Date.now() - 1000), 100);
    check(`${label}: no hand is dealt before the break is over`, !dealtInBreak, { msToBreakEnd: breakEndsAt - Date.now(), hand: handNow(), savedHand });
  }
  const h0 = handNow();
  const stallLimit = Number(process.env.RESTART_STALL_MS) || stallMs;
  const moving = await until(() => handNow() > h0 || row().status === 'completed', stallLimit, 100);
  if (!check(`${label}: the event deals again after the restart`, moving, { secondsWaited: stallLimit / 1000, hand: h0,
    tables: [...new Set(players.filter(p => mine(p)).map(p => p.tableId))].map(id => { const st = tables.get(id); return [id, st?.street, st?.handNo, st?.tournament?.handForHand ? 'h4h' : '', st?.players.map(x => [x.id, x.stack])]; }),
    saved: (savedRoom()?.flights || []).map(f => [f.id, f.handNo, f.players.map(x => [x.id, x.stack])]), roundDue: savedRoom()?.roundDue ?? null })) throw new Error('stalled after restart: ' + label);
  return { room, note };
}

async function settle(ms = 200_000) {
  log('settling', aliveCount(), 'left');
  const completed = await until(() => row().status === 'completed', ms, 250);
  log('settled', completed);
  await sleep(500);
  const t = row(), tx = ledger();
  const byKind = {};
  for (const x of tx) byKind[x.kind] = (byKind[x.kind] || 0) + x.amount;
  const detail = (await srv.get(api())).data;
  const pool = Number(detail?.prizePool ?? detail?.tournament?.prizePool);
  const prizes = sumOf(tx, PRIZE_KINDS), bounties = sumOf(tx, BOUNTY_KINDS);
  // One reference per player: a knockout shared by two winners credits both under its reference.
  const refs = tx.filter(x => x.reference).map(x => x.reference + ' > ' + x.user_id);
  const perPlayerPrizeRows = players.map(p => tx.filter(x => x.user_id === p.id && ['tourney_payout', 'tourney_win'].includes(x.kind)).length);
  // Paid to the champion at the end: bounties of knockouts a restart could not give to a winner.
  const keptForChampion = tx.filter(x => String(x.reference).startsWith('unclaimed-bounty:')).reduce((sum, x) => sum + x.amount, 0);
  const out = { completed, status: t.status, pool, prizes, bounties, keptForChampion, byKind, entrants: t.entrants, extraPool: t.extra_prize_pool,
    prizeRows: tx.filter(x => PRIZE_KINDS.includes(x.kind)).map(x => [x.user_id, x.kind, x.amount]) };
  check('event completed', completed, { status: t.status });
  if (!completed) {
    const room = savedRoom();
    out.stuck = room && { level: room.level, finalTable: room.finalTable, finished: room.finished?.length, flights: room.flights?.map(f => f.players.map(q => [q.id, q.stack, q.pendingChips, q.reserveStacks, q.away])) };
    out.lastStates = [...new Set(players.filter(p => mine(p)).map(p => p.tableId))].map(id => { const st = tables.get(id); return st && { id, street: st.street, handNo: st.handNo, actor: st.actor, fft: st.tournament?.fft, players: st.players.map(x => [x.id, x.stack]) }; });
  }
  check('no non-Play-Money ledger rows', tx.every(x => x.amount === 0 || ['PLAY', 'TICKET'].includes(x.currency)));
  check('no negative balances', db.prepare('SELECT COUNT(*) n FROM users WHERE balance < 0').get().n === 0);
  const repeated = tx.filter(x => x.reference && refs.indexOf(x.reference + ' > ' + x.user_id) !== refs.lastIndexOf(x.reference + ' > ' + x.user_id)).map(x => [x.reference, x.kind, x.user_id, x.amount]);
  check('no ledger reference used twice for one player', new Set(refs).size === refs.length, { rows: refs.length, distinct: new Set(refs).size, repeated: repeated.slice(0, 24) });
  check('nobody is paid two placements', perPlayerPrizeRows.every(n => n <= 1), perPlayerPrizeRows);
  if (completed) check('placement prizes equal the published pool', prizes === pool, { prizes, pool });
  // Ocean KO multipliers are not paid from the bounty pool, so its credits are not entries x bounty.
  if (completed && ['BOUNTY', 'MYSTERY'].includes(t.mode) && !t.time_limit_min && t.bounty_variant !== 'ocean_ko') check('bounty credits equal entries x bounty', bounties === players.length * t.bounty, { bounties, funded: players.length * t.bounty });
  return out;
}

// ---- 1. Progressive knockout: carried heads and paid knockouts across three restarts ----
async function pko() {
  await field('gg-bounty-hunters-pko', 12);
  setPolicy('allin');
  await until(() => aliveCount() <= 10, 90_000, 30);
  await restart('crash between hands (10 left)', { signal: 'SIGKILL' });
  await until(() => aliveCount() <= 7, 90_000, 30);
  if (row().status === 'running') await restart('graceful stop during a hand (7 left)', { signal: 'SIGTERM', mid: true });
  await until(() => aliveCount() <= 4, 90_000, 30);
  if (row().status === 'running') await restart('crash during a hand (4 left)', { signal: 'SIGKILL', mid: true });
  const end = await settle();
  // The room saves who won each knockout that waits for its tick, so a crash there no longer
  // sends the bounty to the champion.
  const waited = facts.restarts.reduce((sum, r) => sum + (r.awaitingTick?.length || 0), 0);
  check('pko: every knockout interrupted by a restart went to the players who won it', end.keptForChampion === 0 && facts.restarts.every(r => !r.keptForChampion),
    { knockoutsAwaitingTheirTick: waited, paidToChampionAtEnd: end.keptForChampion, keptAtRestarts: facts.restarts.map(r => r.keptForChampion || 0) });
  return end;
}

// ---- 1b. Ocean KO: a crash after a knockout's cash is paid, before the room is saved ----
// The room on disk is from before the post-hand tick: the knocked-out players are still seated,
// and the room names who won each knockout. The multiplier was drawn and the cash paid in that
// tick, so the ledger and the receipt are ahead of the room. After the restart the pots are gone
// and the restored room settles each waiting knockout for the saved winners: nobody is paid cash
// a second time, a knockout drawn before the stop keeps its drawn total, and the carried half
// goes onto the winners' bounties. Nothing is left for the champion.
async function oceanReplay() {
  await field('gg-ocean-ko-nlh', 12);
  const bountyRows = () => ledger().filter(x => x.kind === 'bounty');
  const victimOf = reference => Number(String(reference).split(':')[2]);
  // Code from before the receipts has no such table.
  const drawnTotals = () => { try { return new Map(db.prepare("SELECT kind, amount FROM tournament_run_receipts WHERE tournament_id=? AND kind LIKE 'ocean:%'").all(event).map(r => [victimOf(r.kind.slice('ocean:'.length)), r.amount])); } catch { return new Map(); } };
  const paidFor = (rows, id) => rows.filter(r => victimOf(r.reference) === id).reduce((sum, r) => sum + r.amount, 0);
  const hasChips = x => (x.stack || 0) + (x.pendingChips || 0) > 0;
  const headsOf = room => roomSeated(room).filter(hasChips).reduce((sum, x) => sum + (Number(x.bounty) || 0), 0);
  setPolicy('allin');
  const paidSome = await until(() => bountyRows().length > 0, 90_000, 5);
  await closeSockets();
  await srv.stop('SIGKILL');
  const room = savedRoom(), rows = bountyRows(), drawn = drawnTotals();
  const savedWinners = new Map((room?.flights || []).flatMap(f => (f.knockouts || []).map(k => [k.id, k.winners])));
  const waiting = roomSeated(room).filter(x => !hasChips(x)).map(x => ({ id: x.id, head: Number(x.bounty) || 0, drawn: drawn.get(x.id) ?? null, paid: paidFor(rows, x.id) }));
  facts.oceanStop = { bountyRows: rows.length, receipts: drawn.size, waiting, savedWinners: [...savedWinners], headsOfPlayersLeft: headsOf(room),
    // With a 1x draw the drawn total equals the bounty, and a fresh draw is not told apart from the saved one by its size alone.
    drawnDiffersFromBounty: waiting.some(x => x.drawn !== null && x.drawn !== x.head) };
  check('ocean replay: a knockout was paid before the stop', paidSome, { rows: rows.length });
  check('ocean replay: the room on disk still seats a knocked-out player whose cash is paid', waiting.some(x => x.drawn !== null && x.paid > 0), waiting);
  check('ocean replay: the saved room names who won every waiting knockout', waiting.every(x => savedWinners.get(x.id)?.length > 0), { waiting: waiting.map(x => x.id), saved: [...savedWinners] });

  await boot(srv.dataDir);
  const cleared = await until(() => { const now = savedRoom(); return !!now && roomSeated(now).every(hasChips); }, 30_000, 50);
  await sleep(400);
  const after = savedRoom(), rowsAfter = bountyRows(), drawnAfter = drawnTotals();
  const settled = waiting.map(x => ({ id: x.id, drawn: drawnAfter.get(x.id) ?? null, paid: paidFor(rowsAfter, x.id) }));
  const carried = settled.reduce((sum, x) => sum + Math.max(0, (x.drawn ?? 0) - x.paid), 0);
  facts.oceanAfter = { keptForChampion: Number(after?.unclaimedBounty) || 0, seated: roomSeated(after).length, headsOfPlayersLeft: headsOf(after), carried, settled };
  check('ocean replay: the knocked-out seats are cleared after the restart', cleared, { seated: roomSeated(after).map(x => [x.id, x.stack]) });
  check('ocean replay: a knockout paid before the stop is not paid cash again', waiting.filter(x => x.paid > 0).every(x => paidFor(rowsAfter, x.id) === x.paid), { before: waiting, after: settled });
  check('ocean replay: a knockout drawn before the stop keeps its drawn total', waiting.filter(x => x.drawn !== null).every(x => drawnAfter.get(x.id) === x.drawn), { before: waiting, after: settled });
  check('ocean replay: every waiting knockout is settled for its winners', settled.every(x => x.drawn > 0 && x.paid > 0), settled);
  check('ocean replay: nothing is kept for the champion', facts.oceanAfter.keptForChampion === 0, { kept: facts.oceanAfter.keptForChampion });
  check("ocean replay: the winners' bounties grew by the drawn totals less the cash paid", headsOf(after) - headsOf(room) === carried, { before: headsOf(room), after: headsOf(after), carried });

  const alive = players.filter(p => roomSeated(after).some(x => x.id === p.id));
  setPolicy('hold');
  for (const p of alive) { await attach(p); await play(p, 24); }
  await until(() => alive.every(p => mine(p)), 8000);
  for (const p of alive) p.sock?.send({ type: 'sit_out', tableId: p.tableId, value: false });
  await sleep(1000);
  setPolicy('allin');
  const end = await settle();
  check('ocean replay: no bounty of an interrupted knockout is paid to the champion at the end', end.keptForChampion === 0, { paid: end.keptForChampion });
  return end;
}

// ---- 2. Mystery bounty: before the money, and after the envelopes have opened ----
async function mystery() {
  await field('gg-mystery-bounty-main', 12);
  autoPick = true;
  setPolicy('allin');
  await until(() => aliveCount() <= 11, 90_000, 30);
  await restart('crash before the money', { signal: 'SIGKILL' });
  await until(() => ledger().some(x => x.kind === 'mystery_bounty') || row().status === 'completed', 150_000, 30);
  facts.firstMysteryAt = { alive: aliveCount(), status: row().status };
  if (row().status === 'running') await restart('crash after the first envelope', { signal: 'SIGKILL' });
  await until(() => ledger().filter(x => x.kind === 'mystery_bounty').length >= 3 || row().status === 'completed', 90_000, 30);
  if (row().status === 'running') await restart('graceful stop during a hand, envelopes open', { signal: 'SIGTERM', mid: true });
  const end = await settle();
  check('mystery credits equal entries x bounty', (end.byKind.mystery_bounty || 0) === players.length * row().bounty, { mystery: end.byKind.mystery_bounty, funded: players.length * row().bounty });
  return end;
}

// ---- 3. Phoenix: restart right after a paid rebuy and right after a paid add-on ----
async function phoenix() {
  let breakStart = 0;
  const t = await field('gg-phoenix-rebuy', 6, () => {
    const start = Date.now();
    breakStart = Math.ceil((start + 125_000) / 60_000) * 60_000;
    return { gtd: 0, blind_speed: 1, rebuy_until_level: 2, break_sync_min: new Date(breakStart).getUTCMinutes(), break_len_min: 1 };
  });
  const buyer = players[0], bal = p => db.prepare('SELECT balance FROM users WHERE id=?').get(p.id).balance / 100;
  const b0 = bal(buyer);
  const r1 = await srv.post(api() + '/rebuy', { token: buyer.token });
  check('rebuy accepted', r1.status === 200, { status: r1.status, error: msg(r1) });
  if (r1.status === 200) issued += t.rebuy_chips;
  await restart('crash right after a paid rebuy', { signal: 'SIGKILL', mid: true, after: 'fold', extra: (room, note, tx) => {
    const me = roomSeated(room).find(x => x.id === buyer.id);
    note.rebuy = { charged: b0 - bal(buyer), rebuysUsed: me?.rebuysUsed, stack: me?.stack, pending: me?.pendingChips, extraPool: row().extra_prize_pool, rows: tx.filter(x => x.kind === 'tourney_rebuy').length };
    check('rebuy: the charge and the chips both survive', note.rebuy.charged === t.rebuy_cost && me?.rebuysUsed === 1 && note.rebuy.rows === 1 && note.rebuy.extraPool === t.rebuy_cost, note.rebuy);
  } });
  check('rebuy: pool unchanged by the restart', row().extra_prize_pool === t.rebuy_cost && bal(buyer) === b0 - t.rebuy_cost, { extra: row().extra_prize_pool, charged: b0 - bal(buyer) });
  await until(() => Date.now() > breakStart + 2500, 200_000, 250);
  const seated = players.filter(p => mine(p));
  const taker = seated[0], a0 = bal(taker), pool0 = row().extra_prize_pool;
  const a1 = await srv.post(api() + '/addon', { token: taker.token });
  check('add-on accepted during the add-on break', a1.status === 200, { status: a1.status, error: msg(a1), level: tables.get(taker.tableId)?.tournament?.level });
  if (a1.status === 200) issued += t.addon_chips;
  await restart('crash right after a paid add-on', { signal: 'SIGKILL', after: 'fold', breakEndsAt: breakStart + 60_000, extra: (room, note, tx) => {
    const me = roomSeated(room).find(x => x.id === taker.id);
    note.addon = { charged: a0 - bal(taker), addonTaken: me?.addonTaken, stack: me?.stack, pending: me?.pendingChips, poolAdded: row().extra_prize_pool - pool0, rows: tx.filter(x => x.kind === 'tourney_addon').length, addonBreakUntil: room.addonBreakUntil, savedAt: room.savedAt };
    if (a1.status === 200) check('add-on: the charge and the chips both survive', note.addon.charged === t.addon_cost + t.addon_fee && me?.addonTaken === true && note.addon.rows === 1 && note.addon.poolAdded === t.addon_cost, note.addon);
  } });
  const a2 = await srv.post(api() + '/addon', { token: taker.token });
  if (a2.status === 200) issued += t.addon_chips;
  check('add-on cannot be bought twice across a restart', a1.status !== 200 || (a2.status === 409 && bal(taker) === a0 - t.addon_cost - t.addon_fee), { status: a2.status, error: msg(a2), charged: a0 - bal(taker) });
  const other = seated[1], o0 = bal(other);
  const a3 = other && await srv.post(api() + '/addon', { token: other.token });
  facts.addonAfterRestart = a3 && { status: a3.status, error: msg(a3), charged: o0 - bal(other), msIntoBreak: Date.now() - breakStart };
  if (a3?.status === 200) issued += t.addon_chips;
  setPolicy('allin');
  const end = await settle();
  const rebuys = -(end.byKind.tourney_rebuy || 0) / t.rebuy_cost, addons = -(end.byKind.tourney_addon || 0) / (t.addon_cost + t.addon_fee);
  check('pool equals buy-ins + rebuys + add-ons', end.pool === 6 * t.buyin + rebuys * t.rebuy_cost + addons * t.addon_cost, { pool: end.pool, rebuys, addons });
  return end;
}

// ---- 4. N-Stack: reserves held and reserves deployed across restarts ----
async function nstack() {
  const t = await field('gg-nstack-3', 6, () => ({ late_reg: 60, gtd: 0 }));
  facts.startReserves = players.map(p => mine(p)?.reserveStacks ?? null);
  check('every entry starts with one stack in play and the rest in reserve', issued === 6 * t.n_stacks * t.starting_stack, { issued, expected: 6 * t.n_stacks * t.starting_stack });
  const add = (p, count) => srv.post(api() + '/add-stack', { token: p.token, body: { count } });
  const s1 = await add(players[0], 1), s2 = await add(players[1], 2);
  check('manual reserve deployment accepted', s1.status === 200 && s2.status === 200, [s1.status, msg(s1), s2.status, msg(s2)]);
  const expectReserves = room => roomSeated(room).map(x => [x.id, x.reserveStacks, x.stack + (x.pendingChips || 0)]);
  await restart('crash with reserves partly deployed', { signal: 'SIGKILL', mid: true, after: 'fold', extra: (room, note) => {
    note.reserves = expectReserves(room);
    const r = new Map(note.reserves.map(x => [x[0], x[1]]));
    check('reserves: deployed and held counts survive', r.get(players[0].id) === 1 && r.get(players[1].id) === 0 && players.slice(2).every(p => r.get(p.id) === 2), note.reserves);
  } });
  facts.reservesAfterRestart = players.map(p => mine(p)?.reserveStacks ?? null);
  check('reserves shown after the restart match', facts.reservesAfterRestart.join() === [1, 0, 2, 2, 2, 2].join(), facts.reservesAfterRestart);
  const s3 = await add(players[1], 1);
  check('no extra stack after the restart for a player with none left', s3.status === 409, { status: s3.status, error: msg(s3), data: s3.data });
  const s4 = await add(players[2], 1);
  check('a held reserve can still be deployed after the restart', s4.status === 200 && s4.data.reserveStacks === 1, { status: s4.status, data: s4.data });
  await restart('graceful stop between hands', { signal: 'SIGTERM', after: 'allin', extra: (room, note) => { note.reserves = expectReserves(room); } });
  await until(() => aliveCount() <= 3, 120_000, 30);
  if (row().status === 'running') await restart('crash during a hand (3 left)', { signal: 'SIGKILL', mid: true, extra: (room, note) => { note.reserves = expectReserves(room); } });
  return settle();
}

// ---- 5. Featured final table: restart during seat selection and during hand-based levels ----
async function masters() {
  await field('gg-masters-freezeout', 12);
  setPolicy('allin');
  const fft = () => [...tables.values()].map(st => st.tournament?.fft).find(Boolean) || null;
  await until(() => fft()?.seatPickActive || row().status === 'completed', 90_000, 10);
  facts.fftAtStop = fft();
  check('seat selection opens at the final table', !!fft()?.seatPickActive, { fft: fft(), alive: aliveCount() });
  tracing = true;
  // Nobody picks a seat here, so each finalist's 10-second pick clock runs out in turn before a hand is dealt.
  await restart('crash during seat selection', { signal: 'SIGKILL', now: true, after: 'fold', stallMs: 45_000 + 12 * 10_000, extra: (room, note) => { note.fftSeen = facts.fftAtStop; note.snapshotKeys = Object.keys(room); } });
  facts.fftAfterRestart = fft();
  const hand0 = Math.max(0, ...players.filter(p => mine(p)).map(p => p.state.handNo || 0));
  const dealt = await until(() => players.some(p => mine(p) && (p.state.handNo || 0) > hand0 + 1), 60_000, 100);
  check('final table deals after a restart during seat selection', dealt, { hand0, fft: fft(), states: [...new Set(players.filter(p => mine(p)).map(p => p.tableId))].map(id => [id, tables.get(id)?.street, tables.get(id)?.handNo]) });
  tracing = false;
  autoPick = true;
  setPolicy('allin');
  await until(() => aliveCount() <= 6, 120_000, 30);
  const before = [...tables.values()].map(st => st.tournament).find(x => x?.levelEveryHands) || null;
  facts.handLevelsBefore = before && { level: before.level, levelEveryHands: before.levelEveryHands, levelHandBase: before.levelHandBase };
  if (row().status === 'running') await restart('graceful stop during hand-based levels', { signal: 'SIGTERM', mid: true, extra: (room, note) => { note.handLevels = { level: room.level, levelEveryHands: room.levelEveryHands, levelHandBase: room.levelHandBase, levelBase: room.levelBase, handNo: room.flights?.[0]?.handNo }; } });
  return settle();
}

// ---- 6. Shootout: restart between round one and the final ----
async function shootout() {
  await field('gg-shootout-6max', 18);
  setPolicy('allin');
  // Stop the instant the last first-round table has its winner, before the final is seated.
  await until(() => aliveCount() <= 3, 150_000, 5);
  await restart('crash between round one and the final', { signal: 'SIGKILL', now: true, extra: (room, note) => { note.flights = room.flights.map(f => [f.id, f.players.map(x => [x.id, x.stack])]); note.shootoutTable = room.shootoutTable; } });
  return settle();
}

// ---- 7. Survival: restart just before and just after the time-limit cutoff ----
async function survival() {
  const lead = Number(process.env.RESTART_CUTOFF_LEAD_S) || 25;
  let cutoff = 0;
  const t = await field('gg-survival-bounty', 16, s => { const startMs = Date.now() - (s.time_limit_min * 60_000 - lead * 1000); cutoff = startMs + s.time_limit_min * 60_000; return { start_at: new Date(startMs).toISOString() }; });
  setPolicy('fold');
  await until(() => Date.now() > cutoff - 6000, 60_000, 50);
  await restart('crash just before the cutoff', { signal: 'SIGKILL', after: 'fold' });
  facts.msToCutoffAfterFirstRestart = cutoff - Date.now();
  await until(() => Date.now() > cutoff + 4000 || row().status === 'completed', 60_000, 50);
  facts.afterCutoff = { status: row().status, prizeRows: ledger().filter(x => PRIZE_KINDS.includes(x.kind)).length };
  // The cutoff takes the eliminated players' stacks out of play: from here the chips issued are
  // the ones the survivors see in front of them.
  await until(() => !anyLive(), 10_000, 20);
  // No hand is live, so the stacks are final: a finished hand's bets are already in its winner's stack.
  issued = players.reduce((sum, p) => sum + (mine(p)?.stack || 0), 0);
  facts.chipsInPlayAfterCutoff = issued;
  if (row().status === 'running') await restart('crash just after the cutoff', { signal: 'SIGKILL', after: 'allin' });
  setPolicy('allin');
  const end = await settle(120_000);
  check('survival: bounties paid plus bounties rolled into the pool are conserved', end.bounties <= players.length * t.bounty, { bounties: end.bounties, funded: players.length * t.bounty });
  return end;
}

// ---- 7b. Survival: the cutoff is taken again from a room saved before its pool update ----
// A crash between the commit that rolls the eliminated bounties into the pool and the next saved
// room leaves, on disk, the bigger pool and the cutoff's prizes next to a room from before the
// cutoff. A process cannot be stopped inside that window from outside, so the scenario builds the
// same disk state: it stops the server before the cutoff and keeps that room, starts it after
// the cutoff time so the cutoff is taken from exactly that room, stops it again once the rollover
// is recorded, and puts the kept room back before the last start.
async function survivalReplay() {
  const lead = Number(process.env.RESTART_CUTOFF_LEAD_S) || 45;
  const size = Number(process.env.RESTART_FIELD) || 72;
  let cutoff = 0;
  const t = await field('gg-survival-bounty', size, s => { const startMs = Date.now() - (s.time_limit_min * 60_000 - lead * 1000); cutoff = startMs + s.time_limit_min * 60_000; return { start_at: new Date(startMs).toISOString() }; });
  const rawRoom = () => db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(event)?.state || null;
  const receipt = kind => db.prepare('SELECT amount FROM tournament_run_receipts WHERE tournament_id=? AND kind=?').get(event, kind)?.amount ?? null;
  const prizeRows = () => ledger().filter(x => PRIZE_KINDS.includes(x.kind)).map(x => [x.user_id, x.kind, x.amount]);
  const seatedIds = room => roomSeated(room).map(x => x.id).sort((a, b) => a - b);
  setPolicy('fold');
  await until(() => Date.now() > cutoff - 5000, 120_000, 50);

  // 1. Crash before the cutoff. The room on disk is the one the cutoff will be taken from.
  await closeSockets();
  await srv.stop('SIGKILL');
  const kept = rawRoom(), keptRoom = kept ? JSON.parse(kept) : null;
  facts.msToCutoffAtFirstStop = cutoff - Date.now();
  check('replay: the first stop is before the cutoff, with every entry in the saved room',
    Date.now() < cutoff && seatedIds(keptRoom).length === size && receipt('survival-rollover') === null && prizeRows().length === 0,
    { msToCutoff: cutoff - Date.now(), seated: seatedIds(keptRoom).length, receipt: receipt('survival-rollover'), prizeRows: prizeRows().length });
  if (!keptRoom) throw new Error('no saved room before the cutoff');

  // 2. Start after the cutoff time: the cutoff is taken once, from the kept room.
  await until(() => Date.now() > cutoff + 1500, 30_000, 50);
  await boot(srv.dataDir);
  const rolled = await until(() => receipt('survival-rollover') !== null, 30_000, 20);
  await until(() => seatedIds(savedRoom()).length <= t.survival_top_n, 5000, 20);
  await sleep(300);
  await srv.stop('SIGKILL');
  const first = { extraPool: row().extra_prize_pool, prizes: prizeRows(), room: savedRoom(),
    receipts: { rolled: receipt('survival-rollover'), growth: receipt('survival-rollover:growth'), places: receipt('survival-rollover:places') } };
  facts.firstCutoff = { extraPool: first.extraPool, prizeRows: first.prizes.length, receipts: first.receipts, survivors: seatedIds(first.room).length,
    rollover: first.room?.survivalRollover ?? null };
  check('replay: the first cutoff recorded the rollover, its growth and its places', rolled && first.receipts.rolled > 0 && first.receipts.growth > 0 && first.receipts.places === t.survival_top_n, first.receipts);
  check('replay: the first cutoff paid eliminated players in the money', first.prizes.length > 0, { prizeRows: first.prizes.length });
  check('replay: the first cutoff saved a room with only the survivors', seatedIds(first.room).length === t.survival_top_n, { seated: seatedIds(first.room).length });

  // 3. Put the room from before the cutoff back: the pool and the prizes stay as they are.
  db.prepare("UPDATE tourney_state SET state=?, updated_at=datetime('now') WHERE tournament_id=?").run(kept, event);
  check('replay: the room on disk is the one from before the cutoff again', seatedIds(savedRoom()).length === size, { seated: seatedIds(savedRoom()).length });
  await boot(srv.dataDir);
  const retaken = await until(() => seatedIds(savedRoom()).length <= t.survival_top_n, 30_000, 20);
  await sleep(300);
  const second = { extraPool: row().extra_prize_pool, prizes: prizeRows(), room: savedRoom() };
  facts.secondCutoff = { extraPool: second.extraPool, prizeRows: second.prizes.length, survivors: seatedIds(second.room).length, rollover: second.room?.survivalRollover ?? null };
  check('replay: the cutoff is taken again from the older room', retaken, { seated: seatedIds(second.room).length });
  check('replay: the bounties are in the pool once', second.extraPool === first.extraPool && second.extraPool === first.receipts.rolled, { first: first.extraPool, second: second.extraPool, rolled: first.receipts.rolled });
  check('replay: nobody is paid again and nobody new is paid', JSON.stringify(second.prizes) === JSON.stringify(first.prizes), { first: first.prizes.length, second: second.prizes.length });
  check('replay: the same players survive', JSON.stringify(seatedIds(second.room)) === JSON.stringify(seatedIds(first.room)), { first: seatedIds(first.room), second: seatedIds(second.room) });
  check('replay: the places left still carry the rolled bounties', second.room?.survivalRollover?.amount === first.receipts.growth && second.room?.survivalRollover?.places === first.receipts.places,
    { room: second.room?.survivalRollover ?? null, receipts: first.receipts });

  // 4. The survivors come back and play it out; the ledger must hold the whole pool.
  const survivors = players.filter(p => seatedIds(second.room).includes(p.id));
  setPolicy('hold');
  for (const p of survivors) { await attach(p); await play(p, 24); }
  await until(() => survivors.every(p => mine(p)), 8000);
  for (const p of survivors) p.sock?.send({ type: 'sit_out', tableId: p.tableId, value: false });
  await sleep(1000);
  setPolicy('allin');
  return settle(150_000);
}

// ---- 8. Final-table deal: restart while a proposal is open, and after it is accepted ----
async function deal() {
  await field('gg-masters-freezeout', 12);
  autoPick = true;
  setPolicy('allin');
  await until(() => aliveCount() <= 4, 150_000, 20);
  setPolicy('fold');
  await sleep(1500);
  const alive = () => players.filter(p => { const me = mine(p); return me && me.stack + (me.totalBet || 0) > 0; });
  const call = (p, action) => srv.post(api() + '/deal', { token: p.token, body: { action } });
  const state = async () => (await srv.get(api() + '/deal', { token: alive()[0].token })).data?.deal || null;
  const asked = [];
  for (const p of alive()) { const r = await call(p, 'request'); asked.push([p.i, r.status, msg(r) || r.data?.deal?.phase]); }
  // A request made during a hand is 'pending' until that hand settles; the vote opens after it.
  await until(async () => !!(await state())?.splits, 30_000, 500);
  const open = await state();
  facts.proposal = open && { phase: open.phase, voteEndsAt: open.voteEndsAt, splits: open.splits?.map(s => [s.id, s.amount]) };
  if (!check('a deal proposal opens', !!open?.splits, asked)) return settle();
  await restart('crash while a proposal is open', { signal: 'SIGKILL', after: 'fold', paused: true, extra: (room, note) => { note.mttDeal = room.mttDeal && { phase: room.mttDeal.phase, voteEndsAt: room.mttDeal.voteEndsAt, splits: room.mttDeal.splits?.length, accepts: room.mttDeal.accepts }; } });
  const reopened = await state();
  facts.proposalAfterRestart = reopened && { phase: reopened.phase, voteEndsAt: reopened.voteEndsAt, splits: reopened.splits?.map(s => [s.id, s.amount]) };
  check('the open proposal survives the restart with its deadline and shares', !!reopened?.splits && reopened.voteEndsAt === open.voteEndsAt && JSON.stringify(reopened.splits.map(s => [s.id, s.amount])) === JSON.stringify(open.splits.map(s => [s.id, s.amount])), { before: facts.proposal, after: facts.proposalAfterRestart });
  const votes = [];
  for (const p of alive()) { const r = await call(p, 'accept'); votes.push([p.i, r.status, msg(r) || !!r.data?.accepted]); }
  facts.votes = votes;
  const dealRows = () => ledger().filter(x => x.kind === 'tourney_deal');
  await until(() => dealRows().length > 0 || row().status === 'completed', 8000, 200);
  facts.dealRowsBefore = dealRows().map(x => [x.user_id, x.amount]);
  if (row().status === 'running') await restart('crash after the deal is accepted', { signal: 'SIGKILL', extra: (room, note) => { note.completed = !!room.mttDeal?.completed; } });
  setPolicy('allin');
  const end = await settle();
  facts.dealRowsAfter = dealRows().map(x => [x.user_id, x.amount]);
  return end;
}

const run = { pko, 'ocean-replay': oceanReplay, mystery, phoenix, nstack, masters, shootout, survival, 'survival-replay': survivalReplay, deal }[scenario];
if (!run) { console.error('usage: gg-restart-recovery.mjs <pko|ocean-replay|mystery|phoenix|nstack|masters|shootout|survival|survival-replay|deal>'); process.exit(2); }
let result = null, aborted = null;
try { result = await run(); } catch (err) { aborted = err.stack || err.message; check('scenario ran to the end', false, aborted); }
finally {
  clearInterval(picker);
  await closeSockets();
  try { db?.close(); } catch { /* already closed */ }
  if (srv) { await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true }); }
}
const failed = checks.filter(c => !c.pass);
const report = { scenario, event, passed: checks.length - failed.length, failed, result, facts,
  socketErrors: [...new Set(players.flatMap(p => p.errors))], serverErrors: [...new Set(serverErrors)].slice(0, 12), checks: checks.map(c => [c.pass ? 'ok' : 'FAIL', c.name]) };
if (process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH, JSON.stringify(report, null, 1));
console.log(JSON.stringify(report));
process.exit(failed.length ? 1 : 0);
