import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compileFunction } from 'node:vm';

const source = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
const body = source.match(/ws\.onclose = \(\) => \{([\s\S]*?)\n    \};/)[1];
const close = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'everJoined', 'retry', 'window', 'connect']);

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

test('a delayed open from a retired socket cannot mark the table connected or join it', () => {
  const body = source.match(/ws\.onopen = \(\) => \{([\s\S]*?)\n    \};/)[1];
  const open = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'tableId', 'buyin', 'observe', 'everJoined', 'wasSeatedHere', 'seatParam', 'joinWaitRef', 'window', 'quotedRake', 'setStateIsCurrent']);
  const messages = [], states = [], current = [];
  const ws = {send: raw => messages.push(JSON.parse(raw))};
  const ref = {current: {}};
  const notify = (observe = false, quotedRake = null) => open(ws, ref, value => states.push(value), 'fixture', 100, observe, {current:false}, () => false, null, {current:false}, {
    location: {href: 'https://example.test/#/table/fixture'},
  }, quotedRake, value => current.push(value));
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
});

test('a watch link stops asking to watch once this tab took a seat there', () => {
  const body = source.match(/ws\.onopen = \(\) => \{([\s\S]*?)\n    \};/)[1];
  const open = compileFunction(body, ['ws', 'wsRef', 'setConnected', 'tableId', 'buyin', 'observe', 'everJoined', 'wasSeatedHere', 'seatParam', 'joinWaitRef', 'window', 'quotedRake', 'setStateIsCurrent']);
  const joinSent = (seated) => {
    const sent = [], ws = { send: (raw) => sent.push(JSON.parse(raw)) };
    open(ws, { current: ws }, () => {}, 'fixture', 0, true, { current: true }, () => seated, null, { current: false },
      { location: { href: 'https://example.test/#/table/fixture?observe=1' } }, null, () => {});
    return sent[0];
  };
  assert.equal(joinSent(false).observe, true, 'a visitor who only watches keeps watching after a dropped connection');
  // The rejoin mark makes the server return the seat, or watch when it is gone: it never buys in again.
  assert.deepEqual([joinSent(true).observe, joinSent(true).rejoin], [false, true]);
});
