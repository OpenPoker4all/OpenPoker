// SPDX-License-Identifier: AGPL-3.0-only
// Load test with seated players: node tools/table-load/run.mjs --players 120 --seconds 60
// Always starts its own local server with an empty database. It accepts no address on purpose.
import { writeFileSync } from 'node:fs';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { createPlayer } from './player.mjs';
import { judge, summarize } from './policy.mjs';
import { auditMoney, growHistory, startServer } from './server.mjs';

const SETTLE_MS = 8000, BUYIN = 10_000, SIGN_UPS_ALONE = 5, SIGN_UPS_AT_ONCE = 8, TABLES_PER_HOST = 8;
// macOS refuses connections beyond 128 waiting to be accepted, whatever the server does.
const CONNECTIONS_AT_ONCE = 100;
const LONG_PAUSE_MS = 400;
const TOURNAMENT_START_MS = 45_000, TOURNAMENT_STACK = 20_000;
// Registration stops here: 24 tables of 6 (TOURNAMENT_SEAT_CAPACITY in server/index.js).
const TOURNAMENT_PLAYERS = 144;
const HELP = `Seated-player load test (local copy only).
  --players N      seated players (default 60)
  --seconds N      measured time (default 60)
  --mode M         cash or tournament (default cash)
  --seats N        seats per table, 2 to 9 (default 6)
  --think A-B      thinking time in ms (default 1500-5000)
  --history N      stored hands before the test (default 0)
  --slow           macOS: run the server on efficiency cores, close to a small cloud CPU
  --json FILE      also write the result to a file`;

const { values: options } = parseArgs({ options: {
  players: { type: 'string', default: '60' }, seconds: { type: 'string', default: '60' }, mode: { type: 'string', default: 'cash' },
  seats: { type: 'string', default: '6' }, think: { type: 'string', default: '1500-5000' }, history: { type: 'string', default: '0' },
  slow: { type: 'boolean', default: false }, json: { type: 'string' }, help: { type: 'boolean', default: false },
} });
if (options.help) { console.log(HELP); process.exit(0); }

function whole(name, min, max) {
  const value = Number(options[name]);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`--${name} must be a whole number from ${min} to ${max}`);
  return value;
}
const seats = whole('seats', 2, 9), players = whole('players', seats, 3000), seconds = whole('seconds', 5, 3600), history = whole('history', 0, 1_000_000);
const think = /^(\d+)-(\d+)$/.exec(options.think)?.slice(1).map(Number);
if (!think || think[0] > think[1]) throw new Error('--think must look like 1500-5000');
if (!['cash', 'tournament'].includes(options.mode)) throw new Error('--mode must be cash or tournament');
if (options.mode === 'cash' && players % seats) throw new Error(`--players must fill whole tables of ${seats}`);
if (options.mode === 'tournament' && players > TOURNAMENT_PLAYERS) throw new Error(`One tournament seats at most ${TOURNAMENT_PLAYERS} players`);
if (options.slow && process.platform !== 'darwin') throw new Error('--slow needs macOS');

const timings = () => ({ actionMs: [], lobbyMs: [], notificationsMs: [], messages: 0, bytes: 0, actions: 0 });
const metrics = { ...timings(), signUpMs: [], httpErrors: [], socketErrors: [], unexpectedCloses: [], lostActions: 0, tableMoves: 0, reloads: 0 };
const thinkTime = () => think[0] + Math.random() * (think[1] - think[0]);
const say = (text) => console.error(text);
const tally = (list) => Object.fromEntries([...new Set(list)].map((item) => [item, list.filter((x) => x === item).length]));

async function inGroups(items, size, work) {
  const results = [];
  for (let i = 0; i < items.length; i += size) results.push(...await Promise.all(items.slice(i, i + size).map(work)));
  return results;
}

async function post(base, route, token, body = {}) {
  const res = await fetch(base + route, {
    method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(60_000),
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  });
  const data = await res.json();
  if (res.status !== 200) throw new Error(`${route}: ${res.status} ${data.error || ''}`);
  return data;
}

async function signUp(base) {
  const start = performance.now();
  const { token, user } = await post(base, '/api/auth/guest');
  metrics.signUpMs.push(performance.now() - start);
  const player = createPlayer({ base, token, user, metrics, think: thinkTime });
  await player.connect();
  return player;
}

async function seatCash(base, field) {
  const groups = Array.from({ length: field.length / seats }, (_, i) => field.slice(i * seats, (i + 1) * seats));
  return inGroups(groups.map((group, i) => ({ group, host: field[Math.floor(i / TABLES_PER_HOST)] })), 10, async ({ group, host }) => {
    const { id } = await post(base, '/api/tables/host', host.token, {
      economy: 'play_money', game: 'holdem', sb: 50, bb: 100, min_buyin: BUYIN, max_buyin: BUYIN, seats, idempotencyKey: crypto.randomUUID(),
    });
    // Everyone holds a seat before the first buy-in, so house bots find none free.
    for (const player of group) await player.watch(id);
    for (const [i, player] of group.entries()) await player.reserve(i);
    for (const [i, player] of group.entries()) await player.sit(BUYIN, i);
    return id;
  });
}

async function seatTournament(base, field) {
  const startsAt = Date.now() + TOURNAMENT_START_MS;
  const { id } = await post(base, '/api/tournaments/host', field[0].token, {
    economy: 'play_money', name: 'Load test', buyin: 1000, fee: 0, starting_stack: TOURNAMENT_STACK, blind_speed: 3, late_reg: 0,
    max_players: field.length, table_size: 9, start_at: new Date(startsAt).toISOString(), idempotencyKey: crypto.randomUUID(),
  });
  const { invite } = await post(base, `/api/tournaments/${id}/invite`, field[0].token);
  await inGroups(field, 20, (player) => post(base, `/api/tournaments/${id}/register`, player.token, { invite }));
  say(`${field.length} registered; waiting for the start`);
  server.setSlow(true);
  await wait(Math.max(0, startsAt - Date.now()) + 1000);
  const start = performance.now();
  // Everyone opens their table as the event starts, as the "tournament started" notice makes them do.
  await inGroups(field, CONNECTIONS_AT_ONCE, async (player) => {
    const { tableId } = await post(base, `/api/tournaments/${id}/play`, player.token);
    await player.join(tableId);
  });
  metrics.tournamentSeatingMs = Math.round(performance.now() - start);
  return id;
}

/** Every connection drops at once, then everyone comes back: a network cut or an edge restart. */
async function reconnectStorm(field) {
  const seated = field.filter((player) => player.isSeated());
  for (const player of seated) player.drop();
  await wait(1000);
  const start = performance.now();
  const outcome = await inGroups(seated, CONNECTIONS_AT_ONCE, async (player) => {
    try { await player.connect(); return { ms: await player.join() }; } catch { return { ms: null }; }
  });
  const back = outcome.filter((o) => o.ms !== null);
  await wait(2000);
  return { players: seated.length, returned: back.length, seatsLost: seated.filter((p) => !p.isSeated()).length,
    allBackMs: Math.round(performance.now() - start - 2000), joinMs: summarize(back.map((o) => o.ms)) };
}

/** When the server stood still for long, in seconds from the start of the measurement, to match with its timers. */
const longPauses = (probes, from) => probes.filter((p) => p.at >= from && p.loopMaxMs > LONG_PAUSE_MS)
  .map((p) => ({ second: Math.round((p.at - from) / 1000), ms: Math.round(p.loopMaxMs), upSeconds: Math.round(p.upSeconds) }));

function serverFigures(probes, from, to) {
  const rows = probes.filter((p) => p.at >= from && p.at <= to);
  const mean = (key) => Math.round(rows.reduce((n, r) => n + r[key], 0) / Math.max(1, rows.length) * 10) / 10;
  return { cpuPercent: mean('cpuPercent'), loopBusyPercent: mean('loopBusyPercent'), loopP99Ms: summarize(rows.map((r) => r.loopP99Ms)).p95,
    worstPauseMs: Math.round(Math.max(0, ...rows.map((r) => r.loopMaxMs))), rssMb: Math.round(Math.max(0, ...rows.map((r) => r.rssMb))) };
}

// A stopped run still removes its server and database (process 'exit' handlers in server.mjs).
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1));

const server = await startServer({ slow: options.slow });
let field = [], result;
try {
  say(`Server on ${server.base}: ${server.speed} speed units`);
  // A few sign-ups at the measured speed, one after another; then prepare the rest at full speed.
  for (let i = 0; i < SIGN_UPS_ALONE && i < players; i++) field.push(await signUp(server.base));
  const signUpMs = summarize(metrics.signUpMs);
  server.setSlow(false);
  const storedHands = history ? await growHistory(server.dataDir, history) : 0;
  field.push(...await inGroups(Array.from({ length: players - field.length }), SIGN_UPS_AT_ONCE, () => signUp(server.base)));
  say(`${players} players signed up`);
  const seatedWith = options.mode === 'cash' ? { tableIds: await seatCash(server.base, field) } : { tableIds: [], tournamentId: await seatTournament(server.base, field) };
  server.setSlow(true);
  for (const player of field) player.startPolling();
  await wait(SETTLE_MS);
  say(`Everyone is seated; measuring for ${seconds} seconds`);

  Object.assign(metrics, timings());
  const own = monitorEventLoopDelay({ resolution: 5 }); own.enable();
  const from = Date.now();
  await wait(seconds * 1000);
  const to = Date.now(), took = (to - from) / 1000;
  own.disable();
  // Copies: players keep adding to the live lists during the reconnect test.
  const measured = { ...metrics, actionMs: [...metrics.actionMs], lobbyMs: [...metrics.lobbyMs], notificationsMs: [...metrics.notificationsMs] };
  const unseated = options.mode === 'cash' ? field.filter((p) => !p.isSeated()).length : 0;
  const satOut = options.mode === 'cash' ? field.filter((p) => p.wasSatOut()).length : 0;
  const reconnect = await reconnectStorm(field);
  for (const player of field) player.stop();
  const cleanStop = await server.stop();
  const money = auditMoney(server.dataDir, field.map((p) => p.user.id), seatedWith);

  const sums = {
    actionMs: summarize(measured.actionMs), lobbyMs: summarize(measured.lobbyMs), server: serverFigures(server.probes, from, to),
    generatorLoopP99Ms: Math.round(own.percentile(99) / 1e6 * 10) / 10,
    mustBeZero: {
      'lost actions': metrics.lostActions, 'dropped connections': metrics.unexpectedCloses.length, 'failed requests': metrics.httpErrors.length,
      'refused messages': metrics.socketErrors.length, 'players sat out by the clock': satOut, 'players without a seat': unseated, 'seats lost on reconnect': reconnect.seatsLost,
      'wallets that do not match their ledger': money.mismatchedWallets, 'missing chips': money.missingChips ?? 0,
      'server errors': server.log.length, 'unclean stop': cleanStop ? 0 : 1,
    },
  };
  result = {
    mode: options.mode, players, tables: options.mode === 'cash' ? players / seats : Math.ceil(players / 9), seconds, thinkMs: options.think, storedHands,
    speedUnits: server.speed, ...judge(sums), ...sums, notificationsMs: summarize(measured.notificationsMs), signUpMs,
    actionsPerSecond: Math.round(measured.actions / took * 10) / 10, messagesPerSecond: Math.round(measured.messages / took),
    megabitsPerSecond: Math.round(measured.bytes * 8 / took / 1e5) / 10, reconnect, longPauses: longPauses(server.probes, from), tournamentSeatingMs: metrics.tournamentSeatingMs,
    tableMoves: metrics.tableMoves, reloads: metrics.reloads, botsSeated: options.mode === 'cash' ? field.reduce((n, p) => n + p.botsAtTable(), 0) : undefined,
    money, details: { httpErrors: tally(metrics.httpErrors), socketErrors: tally(metrics.socketErrors), closes: tally(metrics.unexpectedCloses), serverErrors: server.log.slice(0, 5) },
  };
  if (options.json) writeFileSync(options.json, JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
} finally {
  for (const player of field) player.stop();
  server.remove();
}
process.exit(result?.pass && result.trustworthy ? 0 : 1);
