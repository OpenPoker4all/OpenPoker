import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';
import { afterTableClose, MAX_FIRST_TRIES } from '../src/lib/tableReconnect.ts';

const source = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
const body = source.match(/ws\.onclose = \(\) => \{([\s\S]*?)\n    \};/)[1];
const run = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'everJoined', 'retry', 'window', 'connect', 'leftTable', 'opened', 'firstTries', 'toast', 'afterTableClose']);
const close = (ws, wsRef, setConnected, everJoined, retry, window, connect, { left = false, opened = true, tries = { current: 0 }, toast = () => {} } = {}) =>
  run(ws, wsRef, setConnected, everJoined, retry, window, connect, { current: left }, opened, tries, toast, afterTableClose);

test('a retired table socket cannot mark its replacement disconnected or schedule a retry', () => {
  const old = {}, replacement = {}, states = [], timers = [];
  close(old, { current: replacement }, value => states.push(value), { current: true }, {}, {
    setTimeout: fn => timers.push(fn),
  }, () => assert.fail('retired socket reconnected'));
  assert.deepEqual(states, []);
  assert.deepEqual(timers, []);
});

test('the current table socket reports disconnect and retries only while still current', () => {
  const ws = {}, ref = { current: ws }, states = [], timers = [];
  let connections = 0;
  close(ws, ref, value => states.push(value), { current: true }, {}, {
    setTimeout: fn => timers.push(fn),
  }, () => connections++);
  assert.deepEqual(states, [false]);
  assert.equal(timers.length, 1);
  timers[0]();
  assert.equal(connections, 1);
  ref.current = {};
  timers[0]();
  assert.equal(connections, 1);
});

test('a player who left the table is never connected again', () => {
  const ws = {}, timers = [];
  for (const [joined, opened] of [[false, true], [false, false], [true, true], [true, false]]) {
    close(ws, { current: ws }, () => {}, { current: joined }, {}, { setTimeout: (fn) => timers.push(fn) }, () => {}, { left: true, opened });
  }
  // Leaving also clears the joined mark while the connection is still open.
  close(ws, { current: ws }, () => {}, { current: false }, {}, { setTimeout: (fn) => timers.push(fn) }, () => {}, { opened: true });
  assert.deepEqual(timers, []);
});

test('a connection refused before it opened is tried a few times, then the player is told once', () => {
  const ws = {}, timers = [], told = [], tries = { current: 0 };
  for (let i = 0; i <= MAX_FIRST_TRIES; i++) {
    close(ws, { current: ws }, () => {}, { current: false }, {}, { setTimeout: (fn) => timers.push(fn) }, () => {}, { opened: false, tries, toast: (t) => told.push(t) });
  }
  assert.equal(timers.length, MAX_FIRST_TRIES);
  assert.equal(told.length, 1);
});

test('a delayed open from a retired socket cannot mark the table connected or join it', () => {
  const body = source.match(/ws\.onopen = \(\) => \{([\s\S]*?)\n    \};/)[1];
  const open = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'tableId', 'buyin', 'observe', 'everJoined', 'wasSeatedHere', 'seatParam', 'joinWaitRef', 'window', 'quotedRake', 'setStateIsCurrent', 'fromLink']);
  const messages = [], states = [], current = [];
  const ws = {send: raw => messages.push(JSON.parse(raw))};
  const ref = {current: {}};
  const notify = (observe = false, quotedRake = null, search = '', fromLink = false) => open(ws, ref, value => states.push(value), 'fixture', 100, observe, {current:false}, () => false, null, {current:false}, {
    location: {href: 'https://example.test/#/table/fixture' + search},
  }, quotedRake, value => current.push(value), {current: fromLink});
  notify();
  assert.deepEqual(states, []);
  assert.deepEqual(current, [], 'nor does it touch what the live connection has delivered');
  assert.deepEqual(messages, []);
  ref.current = ws;
  notify();
  assert.deepEqual(states, [true]);
  assert.deepEqual(current, [false], 'the state held from the connection before is not this connection\'s state');
  assert.deepEqual(messages.map(m => [m.type,m.tableId]), [['join_table','fixture']]);
  assert.equal(messages[0].quotedRake, undefined, 'a link without a quote sends none');

  // A Club card's rake quote goes with a join, and not with a watch-only open.
  notify(false, {percent: 3, cap: 200});
  assert.deepEqual(messages[1].quotedRake, {percent: 3, cap: 200});
  notify(true, {percent: 3, cap: 200});
  assert.equal(messages[2].quotedRake, undefined);
  notify(false, null, '?resume=1');
  assert.equal(messages[3].rejoin, true, 'login on a fresh device must never request another buy-in');
  notify(false, null, '?buyin=100', true);
  assert.equal(messages[4].rejoin, true, 'a page loaded on a table link watches, or returns to a seat already held, and never buys in');
  assert.equal(messages[0].rejoin, false, 'a table chosen in the lobby still buys in');
});

test('a watch link stops asking to watch once this tab took a seat there', () => {
  const body = source.match(/ws\.onopen = \(\) => \{([\s\S]*?)\n    \};/)[1];
  const open = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'tableId', 'buyin', 'observe', 'everJoined', 'wasSeatedHere', 'seatParam', 'joinWaitRef', 'window', 'quotedRake', 'setStateIsCurrent', 'fromLink']);
  const joinSent = (seated) => {
    const sent = [], ws = { send: (raw) => sent.push(JSON.parse(raw)) };
    open(ws, { current: ws }, () => {}, 'fixture', 0, true, { current: true }, () => seated, null, { current: false },
      { location: { href: 'https://example.test/#/table/fixture?observe=1' } }, null, () => {}, { current: false });
    return sent[0];
  };
  assert.equal(joinSent(false).observe, true, 'a visitor who only watches keeps watching after a dropped connection');
  // The rejoin mark makes the server return the seat, or watch when it is gone: it never buys in again.
  assert.deepEqual([joinSent(true).observe, joinSent(true).rejoin], [false, true]);
});
