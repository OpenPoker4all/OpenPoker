import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SHOWCASE_FORMATS, SHOWCASE_RULES, isShowcaseId, planShowcase, showcasePhase, showcaseRegistrants, showcaseRow,
} from './showcase-tournaments.js';

const NOW = Date.parse('2026-11-29T12:00:00Z');
const MIN = 60_000;
const counter = () => { let n = 0; return () => ++n; };
const nlh = SHOWCASE_FORMATS[0];

test('calendar starts stay on half-hour boundaries after arbitrary keeper ticks',()=>{
  for(const minutes of [1,14,29,30,31,59]){
    const now=NOW+minutes*MIN+1234;
    const row=showcaseRow(nlh,'registering',now,1);
    assert.equal(Date.parse(row.start_at),(Math.floor(now/(30*MIN))+1)*30*MIN);
  }
});

test('an empty lobby gets one registering, one late-reg and one running event per game', () => {
  const plan = planShowcase([], NOW, { nextSeq: counter() });
  assert.equal(plan.create.length, SHOWCASE_FORMATS.length * 3);
  for (const fmt of SHOWCASE_FORMATS) {
    const mine = plan.create.filter((c) => c.row.format === fmt.format);
    const phases = mine.map((c) => (c.startNow ? (c.row.late_reg ? 'late' : 'running') : 'registering'));
    assert.deepEqual(phases.sort(), ['late', 'registering', 'running']);
    for (const c of mine) assert.equal(c.row.game, fmt.game);
  }
  assert.deepEqual(plan.start, []);
  assert.deepEqual(plan.retire, []);
});

test('rows created for each phase read as that phase in the lobby once started', () => {
  const reg = showcaseRow(nlh, 'registering', NOW, 1);
  assert.equal(showcasePhase(reg, NOW), 'registering');
  assert.equal(Date.parse(reg.start_at) % (30 * MIN), 0);
  assert.ok(Date.parse(reg.start_at) > NOW);
  const late = { ...showcaseRow(nlh, 'late', NOW, 2), status: 'running' };
  assert.equal(showcasePhase(late, NOW + MIN), 'late');
  const running = { ...showcaseRow(nlh, 'running', NOW, 3), status: 'running' };
  assert.equal(showcasePhase(running, NOW), 'running');
  assert.equal(reg.buyin + reg.fee, 0, 'demo events are freerolls');
  assert.ok(isShowcaseId(reg.id) && reg.id.startsWith('showcase-nlh-'));
});

test('a complete set needs no new events', () => {
  const rows = SHOWCASE_FORMATS.flatMap((fmt, i) => [
    showcaseRow(fmt, 'registering', NOW, i * 10 + 1),
    { ...showcaseRow(fmt, 'late', NOW - 5 * MIN, i * 10 + 2), status: 'running' },
    { ...showcaseRow(fmt, 'running', NOW - 20 * MIN, i * 10 + 3), status: 'running' },
  ]);
  assert.deepEqual(planShowcase(rows, NOW, { nextSeq: counter() }), { create: [], start: [], retire: [] });
});

test('a due registering event starts and becomes the late-reg event; a new registering one replaces it', () => {
  const due = showcaseRow(nlh, 'registering', NOW - 31 * MIN, 1); // start time just passed
  const others = SHOWCASE_FORMATS.slice(1).flatMap((fmt, i) => [
    showcaseRow(fmt, 'registering', NOW, i * 10 + 11),
    { ...showcaseRow(fmt, 'late', NOW, i * 10 + 12), status: 'running' },
    { ...showcaseRow(fmt, 'running', NOW, i * 10 + 13), status: 'running' },
  ]);
  const running = { ...showcaseRow(nlh, 'running', NOW - 40 * MIN, 2), status: 'running' };
  const plan = planShowcase([due, running, ...others], NOW, { nextSeq: () => 99 });
  assert.deepEqual(plan.start, [due.id]);
  assert.equal(plan.create.length, 1);
  assert.equal(plan.create[0].startNow, false);
  assert.equal(plan.create[0].row.format, 'NLH');
});

test('when late registration closes the event counts as running, and a new late-reg event opens', () => {
  const closed = { ...showcaseRow(nlh, 'late', NOW - 31 * MIN, 1), status: 'running' };
  const reg = showcaseRow(nlh, 'registering', NOW, 2);
  const plan = planShowcase([closed, reg], NOW, { nextSeq: counter() });
  const nlhCreates = plan.create.filter((c) => c.row.format === 'NLH');
  assert.equal(nlhCreates.length, 1);
  assert.equal(nlhCreates[0].startNow, true);
  assert.equal(nlhCreates[0].row.late_reg, SHOWCASE_RULES.lateRegMinutes);
});

test('an old empty running row remains history but cannot occupy live coverage forever', () => {
  const orphan = { ...showcaseRow(nlh, 'running', NOW - 24 * 60 * MIN, 1), status: 'running' };
  const registering = showcaseRow(nlh, 'registering', NOW, 2);
  const plan = planShowcase([orphan, registering], NOW, {
    nextSeq: () => 3,
    isActive: row => row.id !== orphan.id,
  });
  const replacement = plan.create.find(c => c.row.format === nlh.format && c.startNow && c.row.late_reg === 0);
  assert.ok(replacement, 'current running coverage is replaced');
  assert.ok(!plan.retire.includes(orphan.id), 'history row is neither deleted nor falsely completed');
});

test('running events continue to their final hand even when more than two overlap', () => {
  const run = (seq, minsAgo) => ({ ...showcaseRow(nlh, 'running', NOW - minsAgo * MIN, seq), status: 'running' });
  const rows = [run(1, 90), run(2, 60), run(3, 30), run(4, 10)];
  const plan = planShowcase(rows, NOW, { nextSeq: counter(), hasHumans: (id) => id === rows[0].id });
  assert.deepEqual(plan.retire, [], 'coverage must not manufacture completed results for active bot games');
});

test('ordinary tournaments are ignored', () => {
  const plan = planShowcase([{ id: 't1', status: 'registering', start_at: new Date(NOW - MIN).toISOString(), late_reg: 90 }], NOW, { nextSeq: counter() });
  assert.deepEqual(plan.start, []);
  assert.equal(plan.create.length, SHOWCASE_FORMATS.length * 3);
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
