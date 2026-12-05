// The organizer builder's core types through POST /api/tournaments/host: each is stored with the
// GG columns, Cash Chip core events are refused for now, and a satellite only targets the same
// organizer's own open Play Money event.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const base = { economy: 'play_money', buyin: 1000, fee: 100, starting_stack: 10000, table_size: 8 };

test('organizers host the core types on the GG engine and satellites only target their own events', async () => {
  const srv = await startServer();
  try {
    const one = await srv.post('/api/auth/register', { body: { login: 'core_host_one', nick: 'HostOne', password: 'Password123!' } });
    const two = await srv.post('/api/auth/register', { body: { login: 'core_host_two', nick: 'HostTwo', password: 'Password123!' } });
    const host = (token, body) => srv.post('/api/tournaments/host', { token, body });
    const mine = async (token) => (await srv.get('/api/tournaments/host', { token })).data;

    const main = await host(one.data.token, { ...base, type: 'freezeout', name: 'Friday Main', start_at: inHours(6) });
    assert.equal(main.status, 200, JSON.stringify(main.data));
    const rebuy = await host(one.data.token, { ...base, type: 'rebuy_addon', rebuy_max: 3, rebuy_until_level: 6, addon_chips: 15000, start_at: inHours(2) });
    assert.equal(rebuy.status, 200, JSON.stringify(rebuy.data));
    const pko = await host(one.data.token, { ...base, type: 'pko', bounty: 400, reentry_max: 1, start_at: inHours(2) });
    assert.equal(pko.status, 200, JSON.stringify(pko.data));

    const listed = await mine(one.data.token);
    const row = (id) => listed.tournaments.find((t) => t.id === id);
    assert.equal(row(main.data.id).payout_curve, 'gg');
    assert.equal(row(main.data.id).reentry_max, 0);
    assert.equal(row(main.data.id).hand_for_hand, 1);
    assert.equal(row(main.data.id).seats_per_table, 8);
    assert.equal(row(main.data.id).play_money, 1);
    assert.deepEqual([row(rebuy.data.id).rebuy_max, row(rebuy.data.id).rebuy_cost, row(rebuy.data.id).addon_chips], [3, 1000, 15000]);
    assert.deepEqual([row(pko.data.id).mode, row(pko.data.id).bounty_variant, row(pko.data.id).bounty, row(pko.data.id).reentry_max], ['BOUNTY', 'pko', 400, 1]);
    assert.equal(listed.coreTypes.play_money.satellite.supported, true);
    assert.equal(listed.coreTypes.organizer.freezeout.supported, false);

    const sat = await host(one.data.token, { ...base, buyin: 100, fee: 10, type: 'satellite', target_tournament_id: main.data.id, start_at: inHours(3) });
    assert.equal(sat.status, 200, JSON.stringify(sat.data));
    const satRow = (await mine(one.data.token)).tournaments.find((t) => t.id === sat.data.id);
    assert.deepEqual([satRow.mode, satRow.target_tournament_id, satRow.target_buyin, satRow.satellite_auto_end, satRow.ticket], ['SATELLITE', main.data.id, 1100, 1, 'Friday Main']);

    const free = await host(one.data.token, { ...base, type: 'freezeout', name: 'Free Main', buyin: 0, fee: 0, start_at: inHours(6) });
    assert.equal(free.status, 200);
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const balances = () => db.prepare('SELECT id, play_chips FROM users WHERE id IN (?, ?) ORDER BY id').all(one.data.user.id, two.data.user.id);
      const buyins = () => db.prepare("SELECT count(*) AS n FROM transactions WHERE kind='tourney_buyin'").get().n;
      const before = balances(), debits = buyins();
      const rejected = await host(one.data.token, { ...base, type: 'satellite', target_tournament_id: free.data.id, start_at: inHours(3) });
      assert.equal(rejected.status, 400, JSON.stringify(rejected.data));
      assert.match(rejected.data.error, /positive/i);
      assert.equal(db.prepare('SELECT count(*) AS n FROM tournaments WHERE target_tournament_id=?').get(free.data.id).n, 0);
      assert.equal(buyins(), debits);
      assert.deepEqual(balances(), before);
    } finally { db.close(); }

    const crossOrganizer = await host(two.data.token, { ...base, type: 'satellite', target_tournament_id: main.data.id, start_at: inHours(3) });
    assert.equal(crossOrganizer.status, 400);
    assert.match(crossOrganizer.data.error, /your own/i);
    const startsLater = await host(one.data.token, { ...base, type: 'satellite', target_tournament_id: main.data.id, start_at: inHours(7) });
    assert.equal(startsLater.status, 400);
    assert.match(startsLater.data.error, /after/i);
    const satToSat = await host(one.data.token, { ...base, type: 'satellite', target_tournament_id: sat.data.id, start_at: inHours(1) });
    assert.match(satToSat.data.error, /satellite/i);

    const cashChips = await host(one.data.token, { ...base, economy: 'organizer', type: 'freezeout', start_at: inHours(2) });
    assert.equal(cashChips.status, 400);
    assert.match(cashChips.data.error, /Play Money first/);
    const badBounty = await host(one.data.token, { ...base, type: 'pko', bounty: 1000, start_at: inHours(2) });
    assert.equal(badBounty.status, 400);
    assert.match(badBounty.data.error, /bounty/i);
  } finally {
    await srv.stop();
  }
});
