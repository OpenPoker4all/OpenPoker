// An administrator cancels a running tournament of an older (non-GG) format. Those events keep
// their own cancellation: every unspent buy-in and reload goes back and the bounty ledger is
// settled, exactly as when the event is deleted. The GG refund schedule is for GG events.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';

test('cancelling a running older-format tournament gives every player still in their entry back', { timeout: 60000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    const admin = await srv.login('admin', 'admin123');
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: 'legacy-cancel', name: 'Legacy Cancel', mode: 'STANDARD', buyin: 1000, fee: 100, gtd: 0, status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1, start_at: new Date(Date.now() + 60_000).toISOString(),
    } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const chips = async (user) => (await srv.get('/api/me', { token: user.token })).data.user.play_chips;
    const users = [];
    for (let i = 1; i <= 2; i += 1) {
      const created = await srv.post('/api/auth/register', { body: { login: `legacy_cancel_${i}`, nick: `Legacy ${i}`, password: 'secret12' } });
      assert.equal(created.status, 200, JSON.stringify(created.data));
      const before = await chips(created.data);
      const joined = await srv.post('/api/tournaments/legacy-cancel/register', { token: created.data.token });
      assert.equal(joined.status, 200, JSON.stringify(joined.data));
      assert.ok(await chips(created.data) < before, 'the entry was paid for');
      users.push({ ...created.data, before });
    }
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      db.prepare("UPDATE tournaments SET start_at=datetime('now','-1 second') WHERE id=?").run('legacy-cancel');
      let status;
      for (let i = 0; i < 100 && status !== 'running'; i += 1) {
        status = (await srv.get('/api/tournaments/legacy-cancel')).data?.tournament?.status;
        if (status !== 'running') await new Promise((resolve) => setTimeout(resolve, 100));
      }
      assert.equal(status, 'running');
      assert.equal((await srv.post('/api/tournaments/legacy-cancel/play', { token: users[0].token })).status, 200);

      const cancel = await srv.post('/api/admin/tournaments/legacy-cancel/cancel', { token: admin });
      assert.equal(cancel.status, 200, JSON.stringify(cancel.data));
      assert.equal(cancel.data.refunded, 2);
      for (const user of users) assert.equal(await chips(user), user.before, 'buy-in and fee are back in full');
      const kinds = db.prepare("SELECT kind, COUNT(*) n FROM transactions WHERE tournament_id=? AND amount>0 GROUP BY kind").all('legacy-cancel');
      assert.deepEqual(kinds.map((row) => [row.kind, row.n]), [['tourney_refund', 2]], 'the refunds are the format\'s own, written once');
      assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get('legacy-cancel').status, 'completed');
      assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get('legacy-cancel').n, 0);
      assert.equal((await srv.post('/api/admin/tournaments/legacy-cancel/cancel', { token: admin })).status, 409, 'a second cancel refunds nothing');
    } finally { db.close(); }
  } finally { await srv.stop(); }
});
