// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, writeFixture } from './test-helpers.js';
import * as times from '../src/lib/serverTime.ts';

test('upcoming notices compare instants, skip disabled events and send a UTC start for the player clock', async t => {
  const srv = await startServer({ env: { TZ: 'UTC', GGPOKER_TOURNEY_SCHEDULER_MS: '3600000' } });
  t.after(() => srv.stop());
  const { token } = (await srv.post('/api/auth/register', {
    body: { login: 'Winter', nick: 'Winter', password: 'only-for-fixture-123' },
  })).data;
  const future = new Date(Date.now() + 3600000).toISOString();
  const ids = ['earlier', 'disabled', 'later'];
  writeFixture(srv.dataDir, db => {
    const insert = db.prepare('INSERT INTO tournaments (id,name,buyin,start_at) VALUES (?,?,0,?)');
    for (const id of ids) insert.run(id, id, future);
  });
  for (const id of ids) assert.equal((await srv.post('/api/tournaments/' + id + '/register', { token, body: {} })).status, 200);
  writeFixture(srv.dataDir, db => {
    db.prepare("UPDATE tournaments SET start_at=? WHERE id='earlier'").run(new Date(Date.now() - 1000).toISOString());
    db.prepare("UPDATE tournaments SET enabled=0 WHERE id='disabled'").run();
  });
  const result = await srv.get('/api/notifications', { token });
  assert.equal(result.status, 200);
  const notices = result.data.items.filter(i => i.kind === 'tournament');
  assert.deepEqual(notices.map(i => i.key), ['tournament:later']);
  assert.equal(notices[0].start_at, future);
});

test('the reminder renders the device date across midnight and leaves other notices alone', () => {
  const previous = process.env.TZ;
  try {
    process.env.TZ = 'Europe/Bucharest';
    const item = { kind: 'tournament', start_at: '2027-01-02T23:30:00Z', body: 'UTC fallback' };
    assert.equal(times.noticeBody(item), 'Starts 2027-01-03 01:30');
    assert.equal(times.noticeBody({ ...item, kind: 'friend' }), item.body);
    assert.equal(times.noticeBody({ ...item, start_at: undefined }), item.body);
  } finally {
    if (previous == null) delete process.env.TZ;
    else process.env.TZ = previous;
  }
});
