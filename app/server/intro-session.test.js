// Startup card UX: a reload in the same browser session goes straight to the app, and a
// tap that lands just as the card leaves on its own is swallowed instead of reaching
// the bottom navigation underneath.
import test from 'node:test';
import assert from 'node:assert/strict';
import { INTRO_SEEN_KEY, TAP_GUARD_MS, TAP_GUARD_MARGIN_PX, introSeen, markIntroSeen, nearRect, swallowTapWithin } from '../src/components/splash/introSession.ts';

const PILL = { left: 300, top: 875, right: 400, bottom: 905 };

function memoryStorage() {
  const data = new Map();
  return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => { data.set(k, String(v)); } };
}

test('the card has not been seen in a fresh session', () => {
  assert.equal(introSeen(memoryStorage()), false);
});

test('once marked, the card counts as seen for the rest of the session', () => {
  const s = memoryStorage();
  markIntroSeen(s);
  assert.equal(s.getItem(INTRO_SEEN_KEY), '1');
  assert.equal(introSeen(s), true);
});

test('blocked storage never hides the card and never throws', () => {
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(introSeen(broken), false);
  assert.doesNotThrow(() => markIntroSeen(broken));
  assert.equal(introSeen(null), false);
});

test('a tap right after the card leaves is swallowed, later taps pass', () => {
  assert.equal(TAP_GUARD_MS, 500);
  const listeners = {};
  const target = { addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: (t) => { delete listeners[t]; } };
  let now = 1000;
  swallowTapWithin(target, PILL, () => now);
  let stopped = false;
  const ev = { clientX: 340, clientY: 890, stopPropagation: () => { stopped = true; }, preventDefault: () => {} };
  now = 1000 + TAP_GUARD_MS - 1;
  listeners.click(ev);
  assert.equal(stopped, true);
  assert.equal(listeners.click, undefined, 'the guard removes itself after one swallowed tap');
});

test('the guard lets a late tap through and removes itself', () => {
  const listeners = {};
  const target = { addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: (t) => { delete listeners[t]; } };
  let now = 0;
  swallowTapWithin(target, PILL, () => now);
  let stopped = false;
  now = TAP_GUARD_MS + 1;
  listeners.click({ clientX: 340, clientY: 890, stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
  assert.equal(stopped, false);
  assert.equal(listeners.click, undefined);
});

test('an early click away from the pill is never swallowed', () => {
  const listeners = {};
  const target = { addEventListener: (t, fn) => { listeners[t] = fn; }, removeEventListener: (t) => { delete listeners[t]; } };
  swallowTapWithin(target, PILL, () => 0);
  let stopped = false;
  listeners.click({ clientX: 60, clientY: 300, stopPropagation: () => { stopped = true; }, preventDefault: () => {} });
  assert.equal(stopped, false);
});

test('near the pill means on it or within the margin', () => {
  assert.equal(TAP_GUARD_MARGIN_PX, 24);
  assert.equal(nearRect(PILL, 350, 890), true);
  assert.equal(nearRect(PILL, 300 - 24, 890), true);
  assert.equal(nearRect(PILL, 300 - 25, 890), false);
  assert.equal(nearRect(PILL, undefined, 890), false);
});
