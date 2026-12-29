// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';

test('a request body cannot name another club as the owner of a subscription tier', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  t.after(() => srv.stop());
  const register = async (login) => (await srv.post('/api/auth/register', {
    body: { login, nick: login, password: 'only-a-test-password' },
  })).data;
  const victim = await register('tier_victim');
  const organizer = await register('tier_organizer');
  const outsider = await register('tier_outsider');
  const db = openFixtureDb(srv.dataDir);
  t.after(() => db.close());
  for (const { user } of [victim, organizer]) {
    db.prepare("INSERT INTO organizer_billing_memberships VALUES(?,'organizer',1,'2099-01-01')").run(user.id);
    db.prepare("INSERT INTO organizer_club_profiles VALUES(?,?,'',0,'','')").run(user.id, user.nick);
  }
  const body = {
    organizerId: victim.user.id, actorId: victim.user.id,
    slug: 'gold', name: 'Injected tier', priceCents: 100, period: 'monthly',
  };
  const tiersOf = async (id) => (await srv.get(`/api/organizers/${id}/tiers`)).data.tiers;

  const refused = await srv.post('/api/organizers/me/tiers', { token: outsider.token, body });
  assert.equal(refused.status, 403);
  assert.deepEqual(await tiersOf(victim.user.id), []);

  // Another organizer's own club gets the tier; the club named in the body does not.
  const own = await srv.post('/api/organizers/me/tiers', { token: organizer.token, body });
  assert.equal(own.status, 200);
  assert.equal(own.data.tier.organizer_id, organizer.user.id);
  assert.deepEqual(await tiersOf(victim.user.id), []);
});
