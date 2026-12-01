// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

test('ecosystem HTTP endpoints serve Founding Creators, paid Cash Table Edit (New Table ID), and custom Cash Chip display unit', async (t) => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  t.after(() => srv.stop());

  // 1. Public Ecosystem catalog (Founding Creators: DansiDanutz, NervixPay, Nervix World + Launch Plugins)
  const eco = await srv.get('/api/marketplace/ecosystem');
  assert.equal(eco.status, 200);
  assert.equal(eco.data.platform.name, 'OpenPlayers.live');
  assert.deepEqual(eco.data.founding_creators.map((c) => c.handle), ['DansiDanutz', 'NervixPay', 'NervixWorld']);
  assert.ok(eco.data.plugins.some((p) => p.id === 'nervixpay-commerce' && p.creator_name === 'NervixPay'));
  assert.ok(eco.data.plugins.some((p) => p.id === 'nervix-world-bridge' && p.creator_name === 'Nervix World'));
  assert.equal(eco.data.tariffs.table_edit_cents, 200);
  assert.equal(eco.data.tariffs.tournament_player_cents, 35);
  assert.equal((await srv.post('/api/marketplace/ecosystem', { body: {} })).status, 405);

  // 2. Fund an Organizer, activate membership, create Cash Table, then Edit -> NEW immutable Table ID (-$2)
  const admin = await srv.login('admin', 'admin123');
  const reg = await srv.post('/api/auth/register', { body: { login: 'eco_host', nick: 'EcoHost', password: 'eco-host-password' } });
  assert.equal(reg.status, 200);
  const host = reg.data;

  const funded = await srv.post('/api/admin/marketplace/billing/credits', {
    token: admin,
    body: { userId: host.user.id, amountCents: 3000, reference: 'eco-host-topup-1' },
  });
  assert.equal(funded.status, 200);

  const sub = await srv.post('/api/marketplace/billing/subscribe', {
    token: host.token,
    body: { role: 'organizer', idempotencyKey: 'eco-sub-1' },
  });
  assert.equal(sub.status, 200);

  const created = await srv.post('/api/tables/host', {
    token: host.token,
    body: { name: 'Alpha Cash', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 10000, seats: 6, rakePercent: 3, rakeCap: 200, idempotencyKey: 'eco-cash-1' },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  const oldId = created.data.id;

  // Balance: 3000 - 900 (membership) - 1000 (cash_setup) = 1100
  let me = await srv.get('/api/marketplace/billing/me', { token: host.token });
  assert.equal(me.data.balance_cents, 1100);

  // Edit table settings -> deducts $2 (200c) and mints a NEW immutable Table ID
  const edited = await srv.post(`/api/marketplace/billing/cash/${encodeURIComponent(oldId)}/edit`, {
    token: host.token,
    body: { name: 'Alpha Cash v2', sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, rakePercent: 4, rakeCap: 300, idempotencyKey: 'eco-edit-1' },
  });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  assert.equal(edited.data.oldTableId, oldId);
  assert.notEqual(edited.data.id, oldId);
  assert.equal(edited.data.table.name, 'Alpha Cash v2');
  assert.equal(edited.data.table.bb, 200);
  assert.equal(edited.data.table.rake_percent, 4);

  me = await srv.get('/api/marketplace/billing/me', { token: host.token });
  assert.equal(me.data.balance_cents, 900);
  assert.equal(me.data.tables.some((row) => row.id === oldId), false);
  assert.equal(me.data.tables.some((row) => row.id === edited.data.id), true);

  // Retrying the same Cash Table Edit idempotencyKey after oldId is retired recovers the new Table ID without double-charging
  const editRetry = await srv.post(`/api/marketplace/billing/cash/${encodeURIComponent(oldId)}/edit`, {
    token: host.token,
    body: { name: 'Alpha Cash v2', sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, rakePercent: 4, rakeCap: 300, idempotencyKey: 'eco-edit-1' },
  });
  assert.equal(editRetry.status, 200, JSON.stringify(editRetry.data));
  assert.equal(editRetry.data.replayed, true);
  assert.equal(editRetry.data.id, edited.data.id);
  assert.equal((await srv.get('/api/marketplace/billing/me', { token: host.token })).data.balance_cents, 900);

  // 3. Set custom Organizer Cash Chip display unit (EUR) and verify on public club card
  const savedProfile = await srv.post('/api/organizers/me/profile', {
    token: host.token,
    body: { name: 'Eco Poker Club', description: 'OpenPlayers launch club', entryFeeCents: 0 },
  });
  assert.equal(savedProfile.status, 200);

  const chipUnit = await srv.post('/api/organizers/me/chip-unit', {
    token: host.token,
    body: { chipUnit: 'EUR', chipUnitNote: '100 Cash Chips = 100 EUR reference scale' },
  });
  assert.equal(chipUnit.status, 200);
  assert.equal(chipUnit.data.chipUnit, 'EUR');

  const clubCard = await srv.get(`/api/organizers/${host.user.id}`);
  assert.equal(clubCard.status, 200);
  assert.equal(clubCard.data.chipUnit, 'EUR');
  assert.equal(clubCard.data.chipUnitNote, '100 Cash Chips = 100 EUR reference scale');
});
