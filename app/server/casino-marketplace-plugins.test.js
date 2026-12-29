// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { startServer } from './test-helpers.js';
import { CASINO_MARKETPLACE_PLUGINS } from './casino-marketplace-plugins.js';
import { ECOSYSTEM_PLUGINS, FOUNDING_CREATORS } from './ecosystem-plugins.js';
import { withFirstPartyCreator } from './first-party-creator.js';
import { CASINO_PLUGINS } from '../src/lib/casinoPlugins.ts';

const IDS = ['casino-blackjack', 'casino-roulette', 'casino-baccarat', 'casino-dragontiger', 'casino-sicbo', 'casino-crash',
  'slot-olympus-gold', 'slot-disco-cat', 'slot-robo-rush', 'slot-clover-cash', 'slot-seven-samurai', 'slot-wild-jungle'];

test('twelve free DansiDanutz casino plugins are published as individual Marketplace products', async () => {
  const srv = await startServer();
  try {
    const response = await srv.get('/api/marketplace');
    assert.equal(response.status, 200);
    const plugins = response.data.products.filter((product) => IDS.includes(product.id));
    assert.deepEqual(plugins.map((plugin) => plugin.id), IDS);
    for (const plugin of plugins) {
      assert.equal(plugin.pricing, 'free');
      assert.equal(plugin.price_cents, 0);
      assert.equal(plugin.status, 'available');
      assert.equal(plugin.access_scope, 'organizer');
      assert.equal(plugin.creator, 'DansiDanutz');
      assert.match(plugin.play_path, /^\/(casino\?game=|slots\/)/);
    }
  } finally { await srv.stop(); }
});

test('an active Club owner can independently publish and hide free casino plugins', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_NERVIXPAY_MANUAL_FUNDING: 'off' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const registered = await srv.post('/api/auth/register', { body: { login: 'casino_plugin_owner', nick: 'Casino Owner', password: 'casino-plugin-test-password' } });
    const { token, user } = registered.data;
    await srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: { userId: user.id, amountCents: 2000, reference: 'casino-plugin-owner-funding' } });
    const subscribed = await srv.post('/api/marketplace/billing/subscribe', { token, body: { role: 'organizer', idempotencyKey: 'casino-plugin-membership' } });
    assert.equal(subscribed.status, 200, JSON.stringify(subscribed.data));
    const slug = (await srv.get('/api/marketplace/billing/me', { token })).data.casino.slug;

    const library = await srv.get(`/api/organizers/${user.id}/library`, { token });
    const freePlugins = library.data.plugins.filter((plugin) => IDS.includes(plugin.id));
    assert.deepEqual(freePlugins.map((plugin) => plugin.id).sort(), [...IDS].sort());
    assert.ok(freePlugins.every((plugin) => plugin.creator === 'DansiDanutz' && plugin.visible === false));

    const visibility = '/api/organizers/me/public-plugin';
    assert.equal((await srv.post(visibility, { token, body: { productId: 'casino-blackjack', visible: true } })).status, 200);
    assert.equal((await srv.post(visibility, { token, body: { productId: 'casino-crash', visible: true } })).status, 200);
    const other = (await srv.post('/api/auth/register', { body: {
      login: 'casino_second', nick: 'Second Club', password: 'casino-second-test-password',
    } })).data;
    const enable = { token: other.token, body: { productId: 'casino-blackjack', visible: true } };
    assert.equal((await srv.post(visibility, enable)).status, 403);
    await srv.post('/api/admin/marketplace/billing/credits', { token: admin, body: {
      userId: other.user.id, amountCents: 2000, reference: 'second-club-funding',
    } });
    await srv.post('/api/marketplace/billing/subscribe', { token: other.token, body: {
      role: 'organizer', idempotencyKey: 'second-club-membership',
    } });
    const otherSlug = (await srv.get('/api/marketplace/billing/me', { token: other.token })).data.casino.slug;
    assert.notEqual(otherSlug, slug);
    const otherGames = async () => (await srv.get(`/api/tenant?slug=${otherSlug}`)).data.casino.plugins
      .filter(p => IDS.includes(p.id)).map(p => p.id).sort();
    assert.deepEqual(await otherGames(), []);
    for (const productId of IDS) {
      const result = await srv.post(visibility, {token:other.token, body:{productId,visible:true}});
      assert.equal(result.status, 200);
    }
    let publicPlugins = (await srv.get(`/api/tenant?slug=${slug}`)).data.casino.plugins;
    const publicCasinoPlugins = publicPlugins.filter((plugin) => IDS.includes(plugin.id));
    assert.deepEqual(publicCasinoPlugins.map((plugin) => plugin.id).sort(), ['casino-blackjack', 'casino-crash']);
    assert.ok(publicCasinoPlugins.every((plugin) => plugin.creator === 'DansiDanutz' && plugin.play_path.startsWith('/casino?game=')));
    assert.ok(publicCasinoPlugins.every((plugin) => !Object.hasOwn(plugin, 'accessKey')));

    await srv.post(visibility, { token, body: { productId: 'casino-blackjack', visible: false } });
    publicPlugins = (await srv.get(`/api/tenant?slug=${slug}`)).data.casino.plugins;
    assert.deepEqual(publicPlugins.filter((plugin) => IDS.includes(plugin.id)).map((plugin) => plugin.id), ['casino-crash']);
    assert.deepEqual(await otherGames(), [...IDS].sort());
  } finally { await srv.stop(); }
});

test('casino Marketplace registry uses unique IDs and launch paths', () => {
  assert.deepEqual(CASINO_MARKETPLACE_PLUGINS.map((plugin) => plugin.id), IDS);
  assert.equal(new Set(CASINO_MARKETPLACE_PLUGINS.map((plugin) => plugin.play_path)).size, IDS.length);
});

test('the page and the server agree on every game, its creator and where it opens', () => {
  assert.deepEqual(Object.keys(CASINO_PLUGINS), IDS);
  for (const plugin of CASINO_MARKETPLACE_PLUGINS) {
    const shown = CASINO_PLUGINS[plugin.id];
    assert.deepEqual([shown.creator, shown.launchPath], [plugin.creator, plugin.play_path]);
    assert.ok(existsSync(new URL(`../public${shown.art}`, import.meta.url)), shown.art);
  }
});

test('DansiDanutz is tracked as the creator in the ecosystem registry and the founding creators', () => {
  const founder = FOUNDING_CREATORS.find((c) => c.handle === 'DansiDanutz');
  for (const id of IDS) {
    const entry = ECOSYSTEM_PLUGINS.find((p) => p.id === id);
    assert.equal(entry?.creator_name, 'DansiDanutz', id);
    assert.ok(founder.plugins.includes(id), id);
  }
  assert.equal(ECOSYSTEM_PLUGINS.find((p) => p.id === 'rake-lab').creator_name, 'DansiDanutz');
});

test('the public Creators directory credits the built-in games, whatever nicknames accounts pick', async () => {
  const srv = await startServer();
  try {
    await srv.post('/api/auth/register', { body: { login: 'credit_copycat', nick: 'DansiDanutz', password: 'copycat-test-password' } });
    const [first, ...rest] = (await srv.get('/api/creators')).data.creators;
    assert.deepEqual([first.name, first.verified, first.pluginCount], ['DansiDanutz', true, IDS.length]);
    assert.deepEqual(first.plugins.map((p) => p.id), IDS);
    assert.ok(rest.every((c) => !c.verified));
    assert.deepEqual((await srv.get('/api/creators?offset=1')).data.creators.filter((c) => c.verified), []);
  } finally { await srv.stop(); }
});

const RAKE_LAB = { id: 'contrib-rake-lab', name: 'Rake Lab' };
const account = (id, nick, plugins) => ({ id, name: nick, nick, plugins, pluginCount: plugins.length });
const directory = (creators, offset = 0) => withFirstPartyCreator({ creators, offset, isPublished: () => true, studioRoot: 'https://creator.example' });

test('the account that owns the published Rake Lab plugin shares the founding creator card', () => {
  const founder = account('founder', 'DansiDanutz', [RAKE_LAB]);
  const listed = directory([account('other', 'Other', []), founder]);
  assert.deepEqual(listed.map((c) => c.id), ['creator-dansidanutz', 'other']);
  assert.deepEqual(listed[0].plugins.map((p) => p.id), [...IDS, RAKE_LAB.id]);
  assert.equal(listed[0].pluginCount, IDS.length + 1);
  assert.equal(founder.plugins.length, 1);
});

test('a copied nickname or another creator is never merged into the founding creator card', () => {
  const copycat = account('copycat', 'DansiDanutz', [{ id: 'contrib-other', name: 'Other' }]);
  const reseller = account('reseller', 'Reseller', [RAKE_LAB]);
  const listed = directory([copycat, reseller]);
  assert.deepEqual(listed.map((c) => c.id), ['creator-dansidanutz', 'copycat', 'reseller']);
  assert.equal(listed[0].pluginCount, IDS.length);
});

test('later directory pages keep every account, so no plugin disappears', () => {
  const founder = account('founder', 'DansiDanutz', [RAKE_LAB]);
  assert.deepEqual(directory([founder], 50), [founder]);
});
