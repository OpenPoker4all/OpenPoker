// SPDX-License-Identifier: AGPL-3.0-only
// Cancelling a running Ocean KO event. What low knockout draws left in the shared reserve is
// bounty money the entries funded, so the players still in get it back with their refunds.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { startServer, writeFixture } from './test-helpers.js';

const EVENT = 'ocean-cancel';
const RESERVE = 31; // does not divide by three, so the odd chip is covered too
const PLAYERS = 3;

test('cancelling a running Ocean KO event refunds the bounty reserve to the players still in', { timeout: 90_000 }, async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  try {
    const admin = await srv.login('admin', 'admin123');
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: EVENT, name: 'Ocean cancel', mode: 'BOUNTY', buyin: 100, fee: 10, gtd: 0, max_players: 6, starting_stack: 10_000,
      start_at: new Date(Date.now() + 3_600_000).toISOString(),
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    writeFixture(dataDir, (db) => db.prepare("UPDATE tournaments SET payout_curve='gg', bounty_variant='ocean_ko', bounty=50 WHERE id=?").run(EVENT));
    const tokens = [];
    for (let i = 0; i < PLAYERS; i += 1) {
      const joined = await srv.post('/api/auth/register', { body: { login: `ocean_cancel_${i}`, nick: `Ocean ${i}`, password: 'secret12' } });
      assert.equal(joined.status, 200, JSON.stringify(joined.data));
      tokens.push(joined.data.token);
      const entered = await srv.post(`/api/tournaments/${EVENT}/register`, { token: joined.data.token });
      assert.equal(entered.status, 200, JSON.stringify(entered.data));
    }
    srv.makeDue(EVENT);
    const seated = await srv.post(`/api/tournaments/${EVENT}/play`, { token: tokens[0] });
    assert.equal(seated.status, 200, JSON.stringify(seated.data));

    // The room is saved at shutdown; the reserve is what a low draw would have left in it.
    await srv.stop('SIGTERM');
    writeFixture(dataDir, (db) => {
      const { state } = db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(EVENT);
      db.prepare('UPDATE tourney_state SET state=? WHERE tournament_id=?').run(JSON.stringify({ ...JSON.parse(state), oceanKoReserve: RESERVE }), EVENT);
    });
    srv = await startServer({ dataDir });

    const cancelled = await srv.post(`/api/admin/tournaments/${EVENT}/cancel`, { token: await srv.login('admin', 'admin123') });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.refunds.length, PLAYERS);
    const refunded = cancelled.data.refunds.reduce((sum, refund) => sum + refund.totalRefund, 0);
    assert.equal(refunded, PLAYERS * 110 + RESERVE, 'every entry and the whole reserve come back');
    const credited = writeFixture(dataDir, (db) => db.prepare("SELECT SUM(amount) total FROM transactions WHERE tournament_id=? AND kind='tourney_cancel_refund'").get(EVENT).total);
    assert.equal(credited, refunded, 'and are credited');
  } finally {
    await srv.stop();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
