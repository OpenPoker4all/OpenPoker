// Acceptance for the organizer core types: an organizer hosts each type through the builder's
// route, four funded entrants (one normal player and three scripted all-in players standing in
// for bots, since private events take no house bots) play it to the last hand, and the wallet
// ledger reconciles: every pool chip collected from entries, re-entries, rebuys and add-ons is
// paid out as prizes or bounties. Every prize, bounty and satellite seat must also reach the
// player the saved hands say earned it: finishing order and knockouts are rebuilt from the hands
// alone, so a right amount paid to the wrong player fails. Each satellite winner is registered in
// the target with exactly one receipt.
import { bountyWonInRun } from './pko-bounty-won.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { startServer } from './test-helpers.js';
import { replayTournament } from './tournament-hand-replay.js';

const FIELD = 4;
const FUNDS = 100_000;
const BASE = { economy: 'play_money', buyin: 1000, fee: 100, starting_stack: 1000, table_size: 6, late_reg: 30, speed: 'hyper', blind_speed: 1 };
const sum = (rows) => rows.reduce((a, b) => a + b, 0);
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A world with an organizer, an admin and FIELD funded entrants (the first is the normal player). */
async function world(tag) {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const admin = await srv.login('admin', 'admin123');
  const organizer = (await srv.post('/api/auth/register', { body: { login: `${tag}_org`, nick: `${tag} Org`, password: 'secret12' } })).data;
  const players = [];
  for (let i = 0; i < FIELD; i++) {
    const made = await srv.post('/api/auth/register', { body: { login: `${tag}_p${i}`, nick: i ? `${tag} Bot ${i}` : `${tag} Normal`, password: 'secret12' } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const funded = await srv.post(`/api/admin/users/${made.data.user.id}`, { token: admin, body: { action: 'set', play_chips: FUNDS } });
    assert.equal(funded.status, 200, JSON.stringify(funded.data));
    players.push(made.data);
  }
  return { srv, organizer, players };
}

const db = (srv, readOnly = false) => {
  const conn = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly });
  conn.exec('PRAGMA busy_timeout = 5000');
  return conn;
};
function update(srv, sql, ...args) { const h = db(srv); try { h.prepare(sql).run(...args); } finally { h.close(); } }
function read(srv, sql, ...args) { const h = db(srv, true); try { return h.prepare(sql).all(...args); } finally { h.close(); } }

async function host(srv, organizer, body) {
  const made = await srv.post('/api/tournaments/host', { token: organizer.token, body });
  assert.equal(made.status, 200, JSON.stringify(made.data));
  // Keep the synchronized hourly break away from this run (it would pause play for five minutes).
  update(srv, 'UPDATE tournaments SET break_sync_min=? WHERE id=?', (new Date().getUTCMinutes() + 30) % 60, made.data.id);
  return made.data.id;
}

async function registerAll(srv, organizer, id, players) {
  const { invite } = (await srv.post(`/api/tournaments/${id}/invite`, { token: organizer.token })).data;
  for (const p of players) {
    const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
  }
  return invite;
}

async function startNow(srv, id) {
  update(srv, "UPDATE tournaments SET start_at=strftime('%Y-%m-%dT%H:%M:%fZ','now','-1 second') WHERE id=?", id);
  for (let i = 0; i < 100; i++) {
    if (read(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0]?.status === 'running') return;
    await wait(100);
  }
  assert.fail(`${id} did not start`);
}

/** Seat the player and go all-in whenever it is their turn. */
async function autoplay(srv, id, player, sockets, { passive = () => false, finishes } = {}) {
  const play = await srv.post(`/api/tournaments/${id}/play`, { token: player.token });
  assert.equal(play.status, 200, JSON.stringify(play.data));
  const socket = srv.socket(player.token); sockets.push(socket); await socket.opened;
  const acted = new Set();
  socket.ws.on('message', (raw) => {
    const message = JSON.parse(String(raw)); const state = message.state;
    // Finish messages as the table sends them (each table broadcasts to every seat, so key by player).
    const evt = message.type === 'event' ? message.event : null;
    if (finishes && evt && ['tourney_payout', 'tourney_win'].includes(evt.type)) finishes.set(`${evt.type}:${evt.id ?? evt.winnerId ?? evt.userId}`, evt);
    if (message.type !== 'state' || !state?.players) return;
    if (state.tournament?.winner) socket.winnerSnapshot = state.tournament.winner;
    const me = state.players.find((s) => s.isMe); const key = `${state.id}:${state.handNo}:${state.turnNo}`;
    if (!me || state.actor !== me.id || acted.has(key)) return;
    acted.add(key);
    socket.send({ type: 'action', tableId: state.id, action: passive() ? 'fold' : 'allin', handNo: state.handNo, turnNo: state.turnNo });
  });
  socket.send({ type: 'join_table', tableId: play.data.tableId });
  return play.data.tableId;
}

async function finished(srv, id, { onTick = async () => {}, timeoutMs = 150_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const status = read(srv, 'SELECT status FROM tournaments WHERE id=?', id)[0]?.status;
    if (status === 'completed') return;
    await onTick();
    await wait(200);
  }
  assert.fail(`${id} did not finish`);
}

/** Wait a bounded time for `condition()` to hold. It never fails: the assertions after it decide. */
async function waitUntil(condition, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (!condition() && Date.now() < deadline) await wait(FINISH_MESSAGE_POLL_MS);
}

/** Pool chips collected (buy-in share of entries, rebuys, add-ons) and paid (prizes, bounties). */
function ledger(srv, id) {
  const rows = read(srv, 'SELECT kind, amount, user_id, reference FROM transactions WHERE tournament_id=? ORDER BY id', id);
  const of = (...kinds) => rows.filter((r) => kinds.includes(r.kind)).map((r) => r.amount);
  return {
    rows,
    entries: of('tourney_buyin').length,
    rebuys: of('tourney_rebuy', 'rebuy').length,
    addons: of('tourney_addon', 'addon').length,
    prizes: sum(of('tourney_win', 'tourney_payout')),
    bounties: sum(of('bounty', 'mystery_bounty', 'pko_winner_bounty')),
  };
}

// Time an add-on break must still have left when it is chosen, and how long (x500 ms) to keep
// trying to buy: long enough to wait for the next minute's break and buy inside it.
const BREAK_MARGIN_MS = 40_000;
const ADDON_POLLS = 200;
// A rebuy + add-on event still has its one-minute break ahead when play is timed, and each round of
// knockouts waits out the 30-second rebuy offer. Five rounds, the most six players can need, take
// 150 of these seconds.
const ADDON_FINISH_MS = 270_000;
// How long a run waits for the champion's finish message after the event is marked completed.
const FINISH_MESSAGE_WAIT_MS = 5_000;
const FINISH_MESSAGE_POLL_MS = 50;

async function runType(tag, body, { reload } = {}) {
  const { srv, organizer, players } = await world(tag);
  const sockets = [];
  const finishes = new Map();
  try {
    const id = await host(srv, organizer, { ...BASE, ...body, name: `${tag} acceptance` });
    const invite = await registerAll(srv, organizer, id, players);
    if (reload === 'addon') {
      // Open a one-minute break as play starts, where rebuys (level 1) and the add-on are sold. The
      // break runs for the whole UTC minute it is synced to, so pick a minute with at least
      // BREAK_MARGIN_MS of it left: late in a minute, use the next one.
      update(srv, 'UPDATE tournaments SET break_sync_min=?, break_len_min=1 WHERE id=?', new Date(Date.now() + BREAK_MARGIN_MS).getUTCMinutes(), id);
    }
    await startNow(srv, id);
    const bought = { rebuy: 0, addon: 0, reentry: 0 };
    // In re-entry runs two players fold until a busted player has re-entered: the first bust then
    // happens before the field reaches the money, where GG closes late registration.
    // In rebuy + add-on runs the normal player folds until they hold both: otherwise, when play
    // starts before the break, an all-in won before the first rebuy request leaves them above the
    // starting stack (no rebuy), and an all-in won or lost before the break ends their event (no
    // add-on). Folding keeps them at or below the starting stack and still in at the break.
    const holdBack = (i) => () => (reload === 'reentry' && i < 2 && !bought.reentry) ||
      (reload === 'addon' && i === 0 && !(bought.rebuy && bought.addon));
    for (const [i, p] of players.entries()) await autoplay(srv, id, p, sockets, { passive: holdBack(i), finishes });
    if (reload === 'addon') {
      const normal = players[0];
      const refused = {};
      const buy = async (kind) => {
        const r = await srv.post(`/api/tournaments/${id}/${kind}`, { token: normal.token });
        if (r.status === 200) bought[kind]++;
        else refused[kind] = `${r.status} ${JSON.stringify(r.data)}`;
      };
      for (let i = 0; i < ADDON_POLLS && !(bought.rebuy && bought.addon); i++) {
        if (!bought.rebuy) await buy('rebuy');
        if (!bought.addon) await buy('addon');
        await wait(500);
      }
      assert.deepEqual(bought, { rebuy: 1, addon: 1, reentry: 0 }, `the normal player bought one rebuy and the add-on (last refusals ${JSON.stringify(refused)})`);
    }
    // A busted player re-enters once (re-entry type, and bounty types that allow it).
    const reenter = reload === 'reentry' ? async () => {
      if (bought.reentry) return;
      for (const p of players) {
        const r = await srv.post(`/api/tournaments/${id}/register`, { token: p.token, body: { invite } });
        if (r.status === 200) { bought.reentry++; await autoplay(srv, id, p, sockets, { finishes }); return; }
      }
    } : undefined;
    await finished(srv, id, { onTick: reenter, ...(reload === 'addon' ? { timeoutMs: ADDON_FINISH_MS } : {}) });
    // The room sends the champion's finish message in the same step that marks the event completed,
    // so the status can be read here before that message has reached a socket: wait for it.
    const championTold = () => [...finishes.keys()].some((key) => key.startsWith('tourney_win:'));
    await waitUntil(championTold, FINISH_MESSAGE_WAIT_MS);
    assert.ok(championTold(), `${tag}: the champion got a finish message`);
    if (reload === 'reentry') assert.equal(bought.reentry, 1, 'one busted player re-entered');
    const t = read(srv, 'SELECT * FROM tournaments WHERE id=?', id)[0];
    const l = ledger(srv, id);
    // What the finish message reports as each player's bounty prize, read from the live ledger.
    const h = db(srv, true);
    const bountyWon = new Map();
    try {
      for (const userId of new Set(l.rows.map((r) => r.user_id))) bountyWon.set(userId, bountyWonInRun(h, { tournamentId: id, userId, runKey: ':' + t.start_at }));
    } finally { h.close(); }
    // Each finish message travels on its own player's socket, so the runner-up's can land after the
    // champion's: wait until every bounty winner has been told, then the checks judge what they heard.
    // An event that takes further buy-ins settles its busts at the end and sends them no finish message,
    // so there is nothing to wait for there.
    const told = (userId) => [...finishes.values()].some((e) => String(e.id ?? e.winnerId ?? e.userId) === String(userId));
    if (!reload) await waitUntil(() => [...bountyWon].every(([userId, won]) => !(won > 0) || told(userId)), FINISH_MESSAGE_WAIT_MS);
    const snapshot = () => sockets.find(socket => socket.winnerSnapshot)?.winnerSnapshot;
    if (body.type === 'pko' && !reload) await waitUntil(snapshot, FINISH_MESSAGE_WAIT_MS);
    return { srv, id, t, l, bought, players, bountyWon, winnerSnapshot: snapshot(), finishes: [...finishes.values()], hands: handsOf(srv, id) };
  } finally {
    for (const s of sockets) await s.close().catch(() => {});
    // The caller asserts on the ledger first; the world is torn down here.
    await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true });
  }
}

const handsOf = (srv, id) => read(srv, 'SELECT hand_no, table_id, players, result, meta FROM hands WHERE tournament_id=? ORDER BY id', id);

/** The paid places, best first, go to the players the hands put in those places. */
function assertPrizeRecipients({ l, hands }, label) {
  const { places } = replayTournament(hands);
  const won = new Map();
  for (const r of l.rows) if (['tourney_win', 'tourney_payout'].includes(r.kind) && r.amount > 0) won.set(r.user_id, (won.get(r.user_id) || 0) + r.amount);
  const expected = places.slice(0, won.size);
  assert.deepEqual([...won.keys()].sort((a, b) => a - b), [...expected].sort((a, b) => a - b), `${label}: prizes go to the top ${won.size} finishers ${JSON.stringify(places)}`);
  expected.slice(1).forEach((id, i) => assert.ok(won.get(expected[i]) >= won.get(id), `${label}: place ${i + 1} is paid at least place ${i + 2}`));
}

/** Every bounty row pays a winner of the pot that knocked that player out; PKO pays every knockout. */
function assertBountyRecipients({ id, l, hands }, label, { everyKnockout = false } = {}) {
  const { knockouts, places } = replayTournament(hands);
  const rows = l.rows.filter((r) => ['bounty', 'mystery_bounty'].includes(r.kind));
  const claimed = new Set();
  const take = (match) => rows.filter((r, i) => !claimed.has(i) && match(r.reference || '') && claimed.add(i));
  const entrySeen = new Map();
  for (const k of knockouts) {
    const entry = (entrySeen.get(k.bustedId) || 0) + 1; entrySeen.set(k.bustedId, entry);
    const fixed = `bounty:${id}:${k.tableId}:${k.handNo}:${k.bustedId}`;
    const pko = `pko:${id}:${k.bustedId}:${entry}`;
    const paid = take((ref) => [fixed, pko].some((pre) => ref === pre || (ref.startsWith(pre) && !/\d/.test(ref[pre.length]))));
    if (everyKnockout) assert.ok(paid.length, `${label}: knockout of ${k.bustedId} in hand ${k.handNo} is paid (${JSON.stringify(rows)})`);
    for (const r of paid) assert.ok(k.winners.includes(r.user_id), `${label}: bounty for ${k.bustedId} went to ${r.user_id}, pot winners ${JSON.stringify(k.winners)}`);
  }
  // Envelopes nobody drew (the field ended before the money) belong to the champion.
  for (const r of take((ref) => ref.startsWith(`mystery-remainder:${id}:`))) assert.equal(r.user_id, places[0], `${label}: undrawn envelopes go to the winner`);
  assert.equal(claimed.size, rows.length, `${label}: no bounty row without a knockout (${JSON.stringify(rows.filter((_, i) => !claimed.has(i)))})`);
  for (const r of l.rows.filter((x) => x.kind === 'pko_winner_bounty')) assert.equal(r.user_id, places[0], `${label}: the winner keeps their own bounty`);
}

function assertReconciled({ t, l, bought }, label) {
  const bountyShare = Number(t.bounty) || 0;
  const entries = l.entries;
  assert.equal(entries, FIELD + bought.reentry, `${label}: one buy-in row per entry`);
  assert.equal(l.rebuys, bought.rebuy, `${label}: one rebuy row per rebuy`);
  assert.equal(l.addons, bought.addon, `${label}: one add-on row per add-on`);
  const collected = entries * (t.buyin - bountyShare) + bought.rebuy * t.rebuy_cost + bought.addon * t.addon_cost;
  assert.equal(l.prizes, collected, `${label}: every prize-pool chip collected is paid (${JSON.stringify(l.rows)})`);
  assert.equal(l.bounties, entries * bountyShare, `${label}: every bounty chip collected is paid`);
}

const results = [];
const record = (type, r) => results.push({ type, entries: r.l.entries, rebuys: r.l.rebuys, addons: r.l.addons, prizes: r.l.prizes, bounties: r.l.bounties });

test('Freezeout plays to the last hand and pays the whole pool', { timeout: 200_000 }, async () => {
  const r = await runType('fz', { type: 'freezeout' });
  assertReconciled(r, 'freezeout'); assertPrizeRecipients(r, 'freezeout'); record('freezeout', r);
});

test('Re-entry sells a second entry to a busted player and pays it out', { timeout: 200_000 }, async () => {
  const r = await runType('re', { type: 'reentry', reentry_max: 1 }, { reload: 'reentry' });
  assertReconciled(r, 're-entry'); assertPrizeRecipients(r, 're-entry'); record('reentry', r);
});

test('Rebuy + Add-on sells both and pays them out', { timeout: 420_000 }, async () => {
  const r = await runType('rb', { type: 'rebuy_addon', rebuy_max: 2, rebuy_until_level: 1, rebuy_cost: 1000, rebuy_chips: 1000, addon_chips: 1500, addon_cost: 500 }, { reload: 'addon' });
  assertReconciled(r, 'rebuy + add-on'); assertPrizeRecipients(r, 'rebuy + add-on'); record('rebuy_addon', r);
});

test('PKO pays every bounty and the prize pool', { timeout: 200_000 }, async () => {
  const r = await runType('pk', { type: 'pko', bounty: 400, reentry_max: 1 }, { reload: 'reentry' });
  assertReconciled(r, 'pko'); assertPrizeRecipients(r, 'pko'); assertBountyRecipients(r, 'pko', { everyKnockout: true }); record('pko', r);
  // The finish message's bounty prize is exactly each player's knockout cash plus the champion's own bounty.
  const paid = new Map();
  for (const row of r.l.rows) if (['bounty', 'pko_winner_bounty'].includes(row.kind) && row.amount > 0) paid.set(row.user_id, (paid.get(row.user_id) || 0) + row.amount);
  assert.ok(paid.size > 0, 'pko: some player won bounties');
  // The lobby's Total Bounty is entrants × starting bounty, so a re-entry must count as an entrant.
  assert.equal(Number(r.t.entrants), r.l.entries, 'pko: every paid entry, re-entries included, is an entrant');
  for (const [userId, won] of r.bountyWon) assert.equal(won, paid.get(userId) || 0, `pko: bounty prize of player ${userId}`);
});

test('a PKO freezeout tells every player who won bounties their bounty prize as they finish', { timeout: 200_000 }, async () => {
  const r = await runType('pf', { type: 'pko', bounty: 400, reentry_max: 0 });
  assert.ok(r.winnerSnapshot);
  assert.equal(r.winnerSnapshot.bountyWon, r.bountyWon.get(r.winnerSnapshot.id), 'the reconnect snapshot includes the champion bounty');
  assertReconciled(r, 'pko freezeout'); assertPrizeRecipients(r, 'pko freezeout'); assertBountyRecipients(r, 'pko freezeout', { everyKnockout: true });
  const winners = [...r.bountyWon].filter(([, won]) => won > 0);
  assert.ok(winners.length > 0, 'pko freezeout: some player won bounties');
  for (const [userId, won] of winners) {
    const told = r.finishes.filter((e) => String(e.id ?? e.winnerId ?? e.userId) === String(userId));
    assert.ok(told.length > 0, `pko freezeout: player ${userId} got a finish message (${JSON.stringify(r.finishes)})`);
    assert.ok(told.some((e) => e.bountyWon === won), `pko freezeout: player ${userId} was told ${won} in bounties, got ${JSON.stringify(told)}`);
  }
});

test('Mystery Bounty pays every envelope and the prize pool', { timeout: 200_000 }, async () => {
  const r = await runType('my', { type: 'mystery', bounty: 500 });
  assertReconciled(r, 'mystery'); assertPrizeRecipients(r, 'mystery'); assertBountyRecipients(r, 'mystery'); record('mystery', r);
  // As in a PKO, each finisher who drew envelopes is told the total, champion's remainder included.
  for (const [userId, won] of [...r.bountyWon].filter(([, w]) => w > 0)) {
    const told = r.finishes.filter((e) => String(e.id ?? e.winnerId ?? e.userId) === String(userId));
    assert.ok(told.some((e) => e.bountyWon === won), `mystery: player ${userId} was told ${won} in bounties, got ${JSON.stringify(told)}`);
  }
});

test('a Satellite awards seats and registers each winner in the exact target event', { timeout: 200_000 }, async () => {
  const { srv, organizer, players } = await world('st');
  const sockets = [];
  try {
    const targetId = await host(srv, organizer, { ...BASE, type: 'freezeout', name: 'st target', buyin: 2000, fee: 200, start_at: new Date(Date.now() + 6 * 3_600_000).toISOString() });
    const id = await host(srv, organizer, { ...BASE, type: 'satellite', name: 'st satellite', buyin: 1100, fee: 100, target_tournament_id: targetId });
    await registerAll(srv, organizer, id, players);
    await startNow(srv, id);
    for (const p of players) await autoplay(srv, id, p, sockets);
    await finished(srv, id);
    const seats = Math.floor((FIELD * 1100) / 2200);
    const winners = read(srv, "SELECT user_id FROM transactions WHERE tournament_id=? AND kind='satellite_win' ORDER BY user_id", id).map((r) => r.user_id);
    const receipts = read(srv, "SELECT user_id, target_tournament_id, status, detail FROM satellite_target_receipts WHERE source_tournament_id=? ORDER BY user_id", id);
    assert.equal(winners.length, seats, `${seats} seats won (${JSON.stringify(ledger(srv, id).rows)})`);
    // The seats belong to the top finishers by the hands, not to whoever the ledger credited.
    const earned = replayTournament(handsOf(srv, id), { maxSurvivors: seats }).places.slice(0, seats).sort((a, b) => a - b);
    assert.deepEqual(winners, earned, 'each seat goes to a player who finished in a seat place');
    assert.deepEqual(receipts.map((r) => r.user_id), earned, `one receipt per winner (${JSON.stringify(receipts)})`);
    assert.ok(receipts.every((r) => r.status === 'registered' && r.target_tournament_id === targetId), `receipts ${JSON.stringify(receipts)}`);
    const registered = read(srv, 'SELECT user_id FROM tourney_regs WHERE tournament_id=? ORDER BY user_id', targetId).map((r) => r.user_id);
    assert.deepEqual(registered, [...winners].sort((a, b) => a - b), 'each winner is registered in the exact target event');
    const l = ledger(srv, id);
    assert.equal(l.entries, FIELD);
    const seatValue = sum(read(srv, "SELECT amount FROM transactions WHERE tournament_id=? AND kind IN ('tourney_win','tourney_payout')", id).map((r) => r.amount));
    record('satellite', { l: { ...l, prizes: seatValue } });
    assert.ok(seatValue <= FIELD * 1100 - seats * 2200, 'only the remainder after the seats is paid in chips');
  } finally {
    for (const s of sockets) await s.close().catch(() => {});
    await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test.after(() => { if (process.env.ACCEPT_REPORT && results.length) console.log('ACCEPTANCE', JSON.stringify(results)); });
