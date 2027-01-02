import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb } from './test-helpers.js';

test('registration and prizes reflect the actual event in the list and the lobby', async t => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '3600000' } });
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const token = await srv.login('admin', 'admin123');
  const get = async id => (await srv.get('/api/tournaments/' + id, { token })).data;
  const list = async id => (await srv.get('/api/tournaments', { token })).data.tournaments.find(row => row.id === id);
  const event = { id: 'capacity-check', name: 'Capacity check', format: 'NLH', game: 'holdem',
    mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 2150, play_money: 1, max_players: 2,
    status: 'registering', start_at: new Date(Date.now() + 3600000).toISOString() };
  assert.equal((await srv.post('/api/admin/tournaments', { token, body: event })).status, 200);

  await t.test('a flight has no paid places or bubble and its final rejects direct entry', async () => {
    const flight = await get('gg-weekender-day1a');
    assert.deepEqual(flight.payouts, []);
    assert.equal(flight.placesPaid, 0);
    assert.equal(flight.bubble, null);
    const final = await get('gg-weekender-final');
    assert.equal(final.lateReg.open, false);
    assert.deepEqual(final.payouts, [{ place: 1, amount: 50000 }]);
    assert.equal((await srv.post('/api/tournaments/gg-weekender-final/register', { token, body: {} })).status, 403);
  });

  await t.test('real reservations fill seats and the legacy pool includes fees', async () => {
    for (const [login, remaining] of [['SeatA', 1050], ['SeatB', 0]]) {
      const user = await srv.post('/api/auth/register', { body: { login, nick: login, password: 'fixture-only-123' } });
      assert.equal(user.status, 200);
      const entry = await srv.post('/api/tournaments/' + event.id + '/register', { token: user.data.token, body: {} });
      assert.equal(entry.status, 200);
      const row = await list(event.id);
      assert.equal(row.overlay, remaining);
      assert.equal(row.registrationFull, login === 'SeatB');
      assert.equal(row.registrationFull, (await get(event.id)).lateReg.full);
    }
    assert.equal((await list(event.id)).prizePool, 2200);
  });

  await t.test('GG overlay excludes fees and bounties and includes extra prize funding', async () => {
    db.prepare("UPDATE tournaments SET payout_curve='gg', mode='BOUNTY', bounty=400, extra_prize_pool=100 WHERE id=?").run(event.id);
    assert.equal((await list(event.id)).overlay, 850);
    db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(event.id);
    assert.equal((await list(event.id))?.overlay, undefined);
  });
});
