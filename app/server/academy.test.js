// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAcademy } from './academy/service.js';
import { reportMailer } from './academy/mail.js';
const email = 'learner@example.test';
function setup() {
  const db = new DatabaseSync(':memory:'),
    sent = [];
  let time = Date.now();
  const send = async (m) => {
    sent.push(m);
  };
  const service = createAcademy(db, send, () => time);
  const call = (op, input = {}) => service.handle(1, 'local', { op, ...input });
  async function start() {
    await call('code', { email });
    const code = sent.at(-1).text.match(/\d{6}/)[0];
    return call('start', { email, emailReport: true, code });
  }
  return { db, sent, service, call, start, advance: (ms) => (time += ms), now: () => time };
}
async function finish(call, g) {
  let last;
  while (!g.done) {
    assert.ok(!g.error, g.error);
    assert.ok(!g.hands && !g.full && !g.seats.some((s) => s.hole));
    last = { id: g.id, turn: g.turn, choice: g.can ? { action: 2, to: g.max } : { action: 1 } };
    g = await call('move', last);
  }
  assert.equal(g.standings.length, 9);
  assert.match(g.full, /My decision mix/);
  assert.equal(g.hands.length, (g.full.match(/^Hand \d+ ·/gm) || []).length);
  return { last, g };
}
test('verified opt-in, private review, replay protection, durable delivery and no repeated opt-in', async () => {
  const { db, sent, service, call, start, now } = setup();
  assert.ok((await call('start', { email, emailReport: true, code: '111111' })).error);
  const first = await start();
  assert.deepEqual((await call('resume')).hole, first.hole);
  assert.ok(
    (await service.handle(2, 'other', { op: 'move', id: first.id, turn: 0, choice: { action: 1 } })).error,
  );
  assert.ok((await call('move', { id: first.id, turn: 0, choice: { action: 2, to: first.max + 1 } })).error);
  assert.equal(sent.length, 1);
  const { last, g } = await finish(call, first);
  assert.equal(g.delivery, 'queued');
  assert.ok((await call('move', last)).error);
  const recovered = createAcademy(db, async (m) => sent.push(m), now);
  await Promise.all([recovered.flush(), recovered.flush()]);
  assert.equal(sent.length, 2);
  assert.equal(sent[1].attachment, g.full);
  assert.equal(sent[1].to, email);
  assert.equal((await call('resume')).delivery, 'sent');
  assert.equal((await service.handle(2, 'other', { op: 'resume' })).ready, true);
  await finish(call, await call('start', { email }));
  await service.flush();
  assert.equal(sent.length, 2);
});
test('opt out during play and address/code binding', async () => {
  const { call, service, sent, advance } = setup();
  await call('code', { email });
  const code = sent[0].text.match(/\d{6}/)[0];
  assert.ok((await call('start', { email: 'other@example.test', emailReport: true, code })).error);
  advance(601000);
  assert.ok((await call('start', { email, emailReport: true, code })).error);
  await call('code', { email });
  const first = await call('start', { email, emailReport: true, code: sent.at(-1).text.match(/\d{6}/)[0] });
  const canceled = await call('cancelEmail', { id: first.id, turn: 0 });
  await finish(call, canceled);
  await service.flush();
  assert.equal(sent.length, 2);
});
test('retry uses same delivery ID and expiry clears private records', async () => {
  const { call, db, start, advance, now } = setup();
  const { g } = await finish(call, await start());
  const ids = [];
  const svc = createAcademy(
    db,
    async (m) => {
      ids.push(m.id);
      if (ids.length === 1) throw Error();
    },
    now,
  );
  await svc.flush();
  await svc.flush();
  assert.equal(ids.length, 1);
  advance(61000);
  await svc.flush();
  assert.deepEqual(ids, [g.id, g.id]);
  advance(86400001);
  svc.clean();
  assert.equal((await call('resume')).ready, true);
  assert.equal(db.prepare('SELECT count(*) n FROM academy_outbox').get().n, 0);
});
test('provider gets full UTF-8 attachment and idempotency key', async () => {
  const send = reportMailer(
    { DANGG_REPORT_FROM: 'test@example.test', DANGG_REPORT_RESEND_KEY: 'fake' },
    async (url, request) => {
      assert.equal(request.headers['Idempotency-Key'], 'review');
      assert.equal(
        Buffer.from(JSON.parse(request.body).attachments[0].content, 'base64').toString(),
        'A♠ · 10♥',
      );
      return Response.json({ id: 'stub' });
    },
  );
  await send({ to: email, attachment: 'A♠ · 10♥', id: 'review' });
  assert.equal(reportMailer({}), null);
});
test('account deletion drops pending mail and reviews', async () => {
  const { service, start, call, sent } = setup();
  await finish(call, await start());
  service.forget(1);
  await service.flush();
  assert.equal(sent.length, 1);
  assert.equal((await call('resume')).ready, true);
});
test('unconfigured mail still permits practice and never accepts opt-in', async () => {
  const svc = createAcademy(new DatabaseSync(':memory:'), null);
  assert.equal((await svc.handle(1, 'x', { op: 'resume' })).mailAvailable, false);
  assert.ok((await svc.handle(1, 'x', { op: 'start', emailReport: true })).error);
  assert.equal((await svc.handle(1, 'x', { op: 'start' })).seats.length, 9);
});
