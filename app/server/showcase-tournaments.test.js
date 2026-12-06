import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOWCASE_FORMATS, SHOWCASE_RULES, isShowcaseId, planShowcase, showcasePhase, showcaseRegistrants, showcaseRow,
  showcaseFormatForSlot, showcaseSlot,
} from './showcase-tournaments.js';

const MIN = 60_000;
const HALF_HOUR = 30 * MIN;
// 12:00 UTC: an even slot boundary.
const NOW = Date.parse('2026-11-29T12:00:00Z');
const counter = () => { let n = 0; return () => ++n; };
const [nlh, plo, sd] = SHOWCASE_FORMATS;
const running = (fmt, startedMinsAgo, seq) => ({ ...showcaseRow(fmt, 'late', NOW - startedMinsAgo * MIN, seq), status: 'running' });

test('calendar starts stay on half-hour boundaries after arbitrary keeper ticks', () => {
  for (const minutes of [1, 14, 29, 30, 31, 59]) {
    const now = NOW + minutes * MIN + 1234;
    const row = showcaseRow(nlh, 'registering', now, 1);
    assert.equal(Date.parse(row.start_at), (Math.floor(now / HALF_HOUR) + 1) * HALF_HOUR);
  }
});

test('the game rotates Hold\'em, Omaha, Short Deck by half-hour slot', () => {
  const slot = showcaseSlot(NOW);
  const games = [0, 1, 2, 3, 4, 5].map((i) => showcaseFormatForSlot(slot + i).key);
  const first = games.indexOf('nlh');
  assert.deepEqual(games.slice(first, first + 3), ['nlh', 'plo', 'sd']);
  assert.equal(showcaseFormatForSlot(slot), showcaseFormatForSlot(slot + 3), 'every third slot repeats the game');
  assert.notEqual(showcaseFormatForSlot(slot).key, showcaseFormatForSlot(slot + 1).key);
});

test('an empty lobby gets one running event now and the next slot\'s registering event, nothing more', () => {
  const plan = planShowcase([], NOW + 7 * MIN, { nextSeq: counter() });
  assert.equal(plan.create.length, 2);
  const [registering, now] = [plan.create.find((c) => !c.startNow), plan.create.find((c) => c.startNow)];
  assert.equal(Date.parse(registering.row.start_at), NOW + HALF_HOUR, 'the next :00 or :30');
  assert.equal(registering.row.format, showcaseFormatForSlot(showcaseSlot(NOW) + 1).format);
  assert.equal(now.row.format, showcaseFormatForSlot(showcaseSlot(NOW)).format, 'the current slot\'s game');
  assert.equal(now.row.late_reg, SHOWCASE_RULES.lateRegMinutes, 'a running event is open to join for its first 30 minutes');
  assert.deepEqual(plan.start, []);
  assert.deepEqual(plan.retire, []);
});

test('with an event running and the next one listed, the keeper does nothing', () => {
  const next = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW) + 1), 'registering', NOW + MIN, 2);
  const plan = planShowcase([running(nlh, 20, 1), next], NOW + MIN, { nextSeq: counter() });
  assert.deepEqual(plan, { create: [], start: [], retire: [] });
});

test('at :00 and :30 exactly one event starts and the following slot is listed', () => {
  const slotFmt = showcaseFormatForSlot(showcaseSlot(NOW));
  const due = showcaseRow(slotFmt, 'registering', NOW - 10 * MIN, 1); // listed for NOW
  assert.equal(Date.parse(due.start_at), NOW);
  const plan = planShowcase([due, running(plo, 25, 2)], NOW, { nextSeq: () => 9 });
  assert.deepEqual(plan.start, [due.id]);
  assert.equal(plan.create.length, 1, 'no extra running event: one is starting');
  assert.equal(plan.create[0].startNow, false);
  assert.equal(Date.parse(plan.create[0].row.start_at), NOW + HALF_HOUR);
  assert.equal(plan.create[0].row.format, showcaseFormatForSlot(showcaseSlot(NOW) + 1).format);
});

test('a due event starting covers an empty lobby: no second event is started beside it', () => {
  const due = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW)), 'registering', NOW - MIN, 1);
  const plan = planShowcase([due], NOW, { nextSeq: counter() });
  assert.deepEqual(plan.start, [due.id]);
  assert.ok(plan.create.every((c) => !c.startNow));
});

test('when every running event has finished, one starts now with registration open', () => {
  const next = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW) + 1), 'registering', NOW + 20 * MIN, 2);
  const stale = running(sd, 24 * 60, 1);
  const plan = planShowcase([stale, next], NOW + 20 * MIN, { nextSeq: () => 3, isActive: (row) => row.id !== stale.id });
  const started = plan.create.filter((c) => c.startNow);
  assert.equal(started.length, 1);
  assert.equal(started[0].row.late_reg, SHOWCASE_RULES.lateRegMinutes);
  assert.ok(!plan.retire.includes(stale.id), 'an old running row stays as history');
});

test('the keeper never creates a running event with registration closed', () => {
  for (const minutes of [0, 5, 29, 30, 45]) {
    const plan = planShowcase([], NOW + minutes * MIN, { nextSeq: counter() });
    for (const c of plan.create) assert.ok(c.row.late_reg > 0, `${minutes} min: ${c.row.id}`);
  }
});

test('leftover registering events of the old three-per-game schedule are retired unless a player registered', () => {
  const next = showcaseFormatForSlot(showcaseSlot(NOW) + 1);
  const others = SHOWCASE_FORMATS.filter((f) => f !== next);
  const keep = showcaseRow(next, 'registering', NOW + MIN, 1);
  const extraA = showcaseRow(others[0], 'registering', NOW + MIN, 2);
  const extraB = showcaseRow(others[1], 'registering', NOW + MIN, 3);
  const plan = planShowcase([keep, extraA, extraB, running(nlh, 5, 4)], NOW + MIN, {
    nextSeq: counter(), hasHumans: (id) => id === extraB.id,
  });
  assert.deepEqual(plan.retire, [extraA.id], 'a registered player keeps their event');
  assert.deepEqual(plan.create, []);
});

test('running events continue to their final hand even when several overlap', () => {
  const rows = [running(nlh, 90, 1), running(plo, 60, 2), running(sd, 30, 3), running(nlh, 10, 4)];
  const plan = planShowcase(rows, NOW, { nextSeq: counter() });
  assert.deepEqual(plan.retire, [], 'coverage must not manufacture completed results for active bot games');
});

test('ordinary tournaments are ignored', () => {
  const plan = planShowcase([{ id: 't1', status: 'running', start_at: new Date(NOW - MIN).toISOString(), late_reg: 90 }], NOW, { nextSeq: counter() });
  assert.deepEqual(plan.start, []);
  assert.equal(plan.create.filter((c) => c.startNow).length, 1, 'only a showcase event counts as showcase coverage');
});

test('rows read as their phase in the lobby and are freerolls', () => {
  const reg = showcaseRow(nlh, 'registering', NOW, 1);
  assert.equal(showcasePhase(reg, NOW), 'registering');
  assert.ok(Date.parse(reg.start_at) > NOW);
  const late = running(nlh, 1, 2);
  assert.equal(showcasePhase(late, NOW), 'late');
  assert.equal(showcasePhase(late, NOW + 30 * MIN), 'running', 'late registration closes 30 minutes in');
  assert.equal(reg.buyin + reg.fee, 0, 'demo events are freerolls');
  assert.ok(isShowcaseId(reg.id) && reg.id.startsWith('showcase-nlh-'));
});

test('demo registrants are stable, distinct bots, and only for demo events', () => {
  const t = showcaseRow(nlh, 'registering', NOW, 7);
  const a = showcaseRegistrants(t);
  assert.equal(a.length, SHOWCASE_RULES.bots);
  assert.deepEqual(showcaseRegistrants(t), a);
  assert.equal(new Set(a.map((r) => r.nick)).size, a.length);
  assert.ok(a.every((r) => r.isBot));
  assert.deepEqual(showcaseRegistrants({ id: 't1' }), []);
});

test('after a long outage an overdue event whose registration would already be closed is replaced by one open to join', () => {
  const stale = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW)), 'registering', NOW - MIN, 1); // listed for NOW
  const later = NOW + (SHOWCASE_RULES.lateRegMinutes + 10) * MIN; // the server comes back 40 minutes late
  const plan = planShowcase([stale], later, { nextSeq: counter() });
  assert.deepEqual(plan.start, [], 'starting it would open a tournament nobody can join');
  assert.ok(plan.retire.includes(stale.id));
  const started = plan.create.filter((c) => c.startNow);
  assert.equal(started.length, 1);
  assert.equal(Date.parse(started[0].row.start_at), later, 'the replacement starts now with registration open');
});

test('an overdue event a player registered for still starts', () => {
  const stale = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW)), 'registering', NOW - MIN, 1);
  const later = NOW + (SHOWCASE_RULES.lateRegMinutes + 10) * MIN;
  const plan = planShowcase([stale], later, { nextSeq: counter(), hasHumans: (id) => id === stale.id });
  assert.deepEqual(plan.start, [stale.id]);
  assert.equal(plan.create.filter((c) => c.startNow).length, 1, 'and a joinable event runs beside it');
});

test('an event a few minutes overdue still starts with the rest of its late registration', () => {
  const due = showcaseRow(showcaseFormatForSlot(showcaseSlot(NOW)), 'registering', NOW - MIN, 1);
  const plan = planShowcase([due], NOW + 5 * MIN, { nextSeq: counter() });
  assert.deepEqual(plan.start, [due.id]);
  assert.equal(plan.create.filter((c) => c.startNow).length, 0);
});

test('the bots fill nine six-seat flights with unique names, leaving a table for players', () => {
  assert.equal(SHOWCASE_RULES.bots, 54);
  assert.equal(SHOWCASE_RULES.maxPlayers - SHOWCASE_RULES.bots, 6);
  const names = showcaseRegistrants({ id: 'showcase-nlh-9' }).map((r) => r.nick);
  assert.equal(names.length, 54);
  assert.equal(new Set(names).size, 54, 'a repeated pool name gets a number');
  assert.ok(names.some((n) => /\d$/.test(n)));
});
