// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { startServer } from './test-helpers.js';

test('Phase 2 & 3 HTTP APIs: signed NervixPay webhook, Tier-2 Slot Plugin Play Money spins, Nervix World bridge, and Club Subscription Tiers', async (t) => {
  const secret = 'phase23-webhook-secret-value-123456';
  const srv = await startServer({
    env: {
      GGPOKER_USAGE_BILLING: 'enforce',
      GGPOKER_ORGANIZER_CHIPS: 'enforce',
      OPENPLAYERS_MARKETPLACE_WEBHOOK_SECRET: secret,
      OPENPLAYERS_WORLD_ORIGIN: 'https://world.nervix.live',
    },
  });
  t.after(() => srv.stop());

  const reg = await srv.post('/api/auth/register', { body: { login: 'p23_host', nick: 'P23Host', password: 'phase23-password' } });
  assert.equal(reg.status, 200);
  const host = reg.data;

  // 1. Signed NervixPay webhook credits Organizer Service Credits automatically (unsigned rejected)
  const rawBody = JSON.stringify({ type: 'credits.organizer.topup', userId: host.user.id, amountCents: 2000, paymentId: 'wh-pay-1' });
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = createHmac('sha256', secret).update(`${ts}.${rawBody}`).digest('hex');

  const badRes = await fetch(srv.base + '/api/webhooks/nervixpay/marketplace', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nervixpay-timestamp': ts, 'x-nervixpay-signature': '0'.repeat(64) },
    body: rawBody,
  });
  assert.equal(badRes.status, 401);

  const okRes = await fetch(srv.base + '/api/webhooks/nervixpay/marketplace', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nervixpay-timestamp': ts, 'x-nervixpay-signature': sig },
    body: rawBody,
  });
  assert.equal(okRes.status, 200);
  const okData = await okRes.json();
  assert.equal(okData.account.balance_cents, 2000);

  // Activate organizer membership & create club
  assert.equal((await srv.post('/api/marketplace/billing/subscribe', { token: host.token, body: { role: 'organizer', idempotencyKey: 'p23-sub' } })).status, 200);
  assert.equal((await srv.post('/api/organizers/me/profile', { token: host.token, body: { name: 'P23 Casino Club', description: 'OpenPlayers + Nervix World', entryFeeCents: 0 } })).status, 200);

  // 2. Organizer creates Tiered Club Subscription Pass
  const tierRes = await srv.post('/api/organizers/me/tiers', {
    token: host.token,
    body: { slug: 'gold', name: 'Gold Club Pass', description: 'Club tables + Nervix World VIP Salon', period: 'monthly', priceCents: 2500, includedClubChips: 25000, includesWorldSalon: true },
  });
  assert.equal(tierRes.status, 200, JSON.stringify(tierRes.data));
  const listedTiers = await srv.get(`/api/organizers/${host.user.id}/tiers`);
  assert.equal(listedTiers.status, 200);
  assert.equal(listedTiers.data.tiers.length, 1);
  assert.equal(listedTiers.data.tiers[0].slug, 'gold');

  const player = await srv.post('/api/auth/register', {
    body: { login: 'p23_player', nick: 'P23Player', password: 'phase23-password' },
  });
  assert.equal(player.status, 200);
  const denied = await srv.post('/api/organizers/me/tiers', {
    token: player.data.token,
    body: { organizerId: host.user.id, actorId: host.user.id, slug: 'gold', name: 'Changed', priceCents: 100 },
  });
  assert.equal(denied.status, 403);
  const after = await srv.get(`/api/organizers/${host.user.id}/tiers`);
  assert.deepEqual(after.data.tiers, listedTiers.data.tiers);

  // 3. Tier-2 Slot Plugin Play Money API (Emerald Orbit)
  const slots = await srv.get('/api/plugins/slots');
  assert.equal(slots.status, 200);
  assert.ok(slots.data.plugins.some((p) => p.id === 'emerald-orbit-slots'));
  const spin = await srv.post('/api/plugins/slots/emerald-orbit-slots/spin', { token: host.token, body: { bet: 100 } });
  assert.equal(spin.status, 200, JSON.stringify(spin.data));
  assert.equal(spin.data.play_money, true);
  assert.equal(spin.data.stops.length, 5);

  // 4. Nervix World 3D Salon Bridge API
  const worldStatus = await srv.get('/api/world/status', { token: host.token });
  assert.equal(worldStatus.status, 200);
  assert.equal(worldStatus.data.enabled, true);
  assert.equal(worldStatus.data.door, 'bld_dangg');

  const claim = await srv.post('/api/world/claim', { token: host.token, body: { kind: 'club_salon', sourceId: `club-${host.user.id}` } });
  assert.equal(claim.status, 200);
  assert.ok(claim.data.url.startsWith('https://world.nervix.live/?from=openplayers&door=bld_dangg&claim='));
  const viewed = await srv.post(`/api/world/claim/${claim.data.claimId}/view`, { token: host.token, body: {} });
  assert.equal(viewed.status, 200);
  assert.ok(viewed.data.claimed_at);
});
