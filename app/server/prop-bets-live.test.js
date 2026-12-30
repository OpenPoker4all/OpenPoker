// SPDX-License-Identifier: AGPL-3.0-only
// A club event that starts without a player who is already at four tables returns their entry and their
// Last Longer stake. The others play on for theirs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';

const later = () => new Date(Date.now() + 3_600_000).toISOString();

test('a player left out of a club event at its start leaves its Last Longer with their stake', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '600000' } });
  const db = openFixtureDb(srv.dataDir);
  try {
    const post = async (path, who, body = {}) => {
      const r = await srv.post(path, { token: who.token, body });
      assert.equal(r.status, 200, `${path}: ${JSON.stringify(r.data)}`);
      return r.data;
    };
    const people = [];
    for (const name of ['owner', 'busy', 'second', 'third', 'filled']) {
      people.push((await srv.post('/api/auth/register', { body: { login: `leftout_${name}`, nick: `leftout ${name}`, password: 'left-out-password' } })).data);
    }
    const [owner, busy, second, third, filled] = people;
    await post('/api/marketplace/billing/free-week', owner);
    for (let i = 0; i < 4; i++) {
      const filler = await post('/api/tournaments/host', third, { economy: 'play_money', name: `Busy ${i + 1}`, mode: 'STANDARD', buyin: 0, fee: 0, starting_stack: 10000, blind_speed: 60, late_reg: 0, max_players: 6, start_at: later() });
      const { invite } = await post(`/api/tournaments/${filler.id}/invite`, third);
      for (const who of [busy, i % 2 ? second : filled]) await post(`/api/tournaments/${filler.id}/register`, who, { invite });
      srv.makeDue(filler.id);
      await post(`/api/tournaments/${filler.id}/play`, busy);
    }
    const { id } = await post('/api/tournaments/host', owner, { economy: 'organizer', name: 'Left out event', format: 'NLH', mode: 'STANDARD', buyin: 100, fee: 10, starting_stack: 1000, blind_speed: 5, rebuy_max: 1, rebuy_until_level: 6, late_reg: 6, start_at: later(), idempotencyKey: 'left-out-event' });
    db.prepare('INSERT INTO organizer_chip_accounts(organizer_id,account_key,balance) VALUES(?,?,?) ON CONFLICT DO UPDATE SET balance=excluded.balance').run(owner.user.id, `wallet:${owner.user.id}`, 9000);
    for (const who of [busy, second, third]) {
      const key = `left-out-${who.user.id}`;
      await post('/api/marketplace/chips/transfer', owner, { organizerId: owner.user.id, toUserId: who.user.id, amount: 500, key });
      await post('/api/marketplace/chips/tickets', who, { tournamentId: id, key });
      await post(`/api/tournaments/${id}/register`, who);
    }
    const before = await srv.balance(busy.token);
    const { bet } = await post('/api/propbets', second, { type: 'last_longer', tournamentId: id, amount: 500, maxBettors: 4 });
    for (const who of [busy, third]) await post(`/api/propbets/${bet.id}/join`, who);
    assert.equal(await srv.balance(busy.token), before - 500);

    srv.makeDue(id);
    await post(`/api/tournaments/${id}/play`, second);
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(id).status, 'running');
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${busy.user.id}`).balance, 500, 'the entry came back');
    assert.equal(await srv.balance(busy.token), before, 'and so did the side bet');
    const now = (await srv.get(`/api/propbets/${bet.id}`)).data.bet;
    assert.deepEqual([now.players, now.pot], [2, 1000]);
  } finally { db.close(); await srv.stop(); }
});
