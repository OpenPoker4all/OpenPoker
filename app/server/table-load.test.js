// SPDX-License-Identifier: AGPL-3.0-only
// The rules of the seated-player load test (tools/table-load): how it plays and how it judges a run.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { setTimeout as wait } from 'node:timers/promises';
import { createPlayer } from '../tools/table-load/player.mjs';
import { chooseAction, judge, LIMITS, summarize, turnFor } from '../tools/table-load/policy.mjs';

const ME = 7;
const state = (over = {}, me = {}) => ({
  actor: ME, street: 'flop', handNo: 3, turnNo: 9, currentBet: 200, minRaise: 100, raiseLocked: false,
  players: [{ id: ME, bet: 50, stack: 5000, folded: false, allIn: false, ...me }, { id: 8, bet: 200, stack: 100 }], ...over,
});
const good = (over = {}) => ({
  actionMs: { p95: 40, p99: 90 }, lobbyMs: { p95: 100 }, server: { loopBusyPercent: 30 }, generatorLoopP99Ms: 8,
  mustBeZero: { 'missing chips': 0 }, ...over,
});

test('a player acts only on their own live turn', () => {
  assert.deepEqual([turnFor(state(), ME).handNo, turnFor(state(), ME).turnNo, turnFor(state(), ME).toCall], [3, 9, 150]);
  assert.equal(turnFor(state({ actor: 8 }), ME), null);
  assert.equal(turnFor(state({ street: 'ended' }), ME), null);
  assert.equal(turnFor(state({}, { folded: true }), ME), null);
  assert.equal(turnFor(state({}, { allIn: true }), ME), null);
  assert.equal(turnFor(state({ players: [] }), ME), null);
});

test('every chosen action is legal', () => {
  const facing = state(), free = state({ currentBet: 50 });
  assert.deepEqual(chooseAction(facing, turnFor(facing, ME), 0.1), { action: 'fold' });
  assert.deepEqual(chooseAction(facing, turnFor(facing, ME), 0.5), { action: 'call' });
  assert.deepEqual(chooseAction(facing, turnFor(facing, ME), 0.95), { action: 'raise', amount: 300 });
  assert.deepEqual(chooseAction(free, turnFor(free, ME), 0.1), { action: 'raise', amount: 150 });
  assert.deepEqual(chooseAction(free, turnFor(free, ME), 0.5), { action: 'check' });
  const locked = state({ raiseLocked: true });
  assert.deepEqual(chooseAction(locked, turnFor(locked, ME), 0.95), { action: 'call' });
  const short = state({}, { stack: 200 });
  assert.deepEqual(chooseAction(short, turnFor(short, ME), 0.95), { action: 'call' });
});

test('percentiles come from the sorted values', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.deepEqual(summarize(values), { count: 100, p50: 50, p95: 95, p99: 99, max: 100 });
  assert.equal(summarize([]).p95, null);
});

test('a run passes only inside every limit', () => {
  assert.deepEqual(judge(good()), { pass: true, failures: [], trustworthy: true });
  for (const over of [
    { actionMs: { p95: LIMITS.actionP95Ms + 1, p99: 300 } }, { actionMs: { p95: 40, p99: LIMITS.actionP99Ms + 1 } },
    { actionMs: { p95: null, p99: null } }, { lobbyMs: { p95: LIMITS.lobbyP95Ms + 1 } },
    { server: { loopBusyPercent: LIMITS.loopBusyPercent + 1 } }, { mustBeZero: { 'missing chips': -30 } },
  ]) assert.equal(judge(good(over)).pass, false, JSON.stringify(over));
});

test('a load generator that cannot keep up makes the figures untrustworthy', () => {
  assert.equal(judge(good({ generatorLoopP99Ms: LIMITS.generatorLoopP99Ms + 1 })).trustworthy, false);
});

test('a refused or ended notification stream counts as a failed request', async () => {
  for (const [status, expected] of [[503, 'stream 503'], [200, 'stream ended']]) {
    const server = createServer((req, res) => { res.writeHead(req.url.endsWith('/stream') ? status : 200); res.end('{}'); });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    const metrics = { httpErrors: [], notificationsMs: [], lobbyMs: [] };
    const player = createPlayer({ base: `http://127.0.0.1:${server.address().port}`, token: 't', user: { id: ME, nick: 'n' }, metrics, think: () => 0, streamStartMs: 0 });
    try {
      player.startPolling();
      for (let i = 0; i < 100 && !metrics.httpErrors.length; i++) await wait(20);
      assert.deepEqual(metrics.httpErrors, [expected]);
    } finally { player.stop(); server.closeAllConnections(); server.close(); }
  }
});
