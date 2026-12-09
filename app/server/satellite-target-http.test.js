import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';
import { registerSatelliteTarget } from './satellite-target.js';

test('admin-bound satellite award admits its winner to the target exactly once without a money buy-in', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const sourceStart = new Date(Date.now() + 3_600_000).toISOString();
    const targetStart = new Date(Date.now() + 7_200_000).toISOString();
    const common = { buyin: 0, fee: 0, gtd: 0, start_at: targetStart, status: 'registering', max_players: 9, starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1 };
    const targetCreate = await srv.post('/api/admin/tournaments', { token: admin, body: { ...common, id: 'target-major', name: 'Target Major', mode: 'STANDARD' } });
    assert.equal(targetCreate.status, 200, JSON.stringify(targetCreate.data));
    const sourceCreate = await srv.post('/api/admin/tournaments', { token: admin, body: { ...common, start_at: sourceStart, id: 'source-sat', name: 'Source Satellite', mode: 'SATELLITE', ticket: 'Target Major', target_tournament_id: 'target-major' } });
    assert.equal(sourceCreate.status, 200, JSON.stringify(sourceCreate.data));
    const registration = await srv.post('/api/auth/register', { body: { login: 'sat_target_winner', nick: 'Satellite Winner', password: 'secret12' } });
    assert.equal(registration.status, 200);
    const userId = registration.data.user.id;

    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const before = db.prepare('SELECT balance,play_chips,tickets FROM users WHERE id=?').get(userId);
      db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(userId);
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
        VALUES(?,?,?,?,?,?,?,?)`).run(userId, 'satellite_win', 'TICKET', 1, before.tickets + 1, 'Target Major ticket', 'satellite:ticket:source-sat', 'source-sat');
      assert.deepEqual(registerSatelliteTarget(db, { userId, sourceTournamentId: 'source-sat' }), { status: 'registered', targetTournamentId: 'target-major' });
      assert.deepEqual(registerSatelliteTarget(db, { userId, sourceTournamentId: 'source-sat' }), { status: 'registered', targetTournamentId: 'target-major' });
      const after = db.prepare('SELECT balance,play_chips,tickets FROM users WHERE id=?').get(userId);
      assert.deepEqual(after, before);
      assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='tourney_buyin'").get(userId).n, 0);
      assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('target-major').entrants, 1);
    } finally { db.close(); }

    const detail = await srv.get('/api/tournaments/target-major');
    assert.equal(detail.status, 200);
    assert.deepEqual(detail.data.players.map(player => player.nick), ['Satellite Winner']);
    const locked=await srv.post('/api/tournaments/target-major/unregister',{token:registration.data.token});
    assert.equal(locked.status,409);
    assert.match(locked.data.error,/reserved target seat/);
    const removed=await srv.post('/api/admin/tournaments',{token:admin,body:{id:'target-major',delete:true}});
    assert.equal(removed.status,409);
    assert.deepEqual((await srv.get('/api/tournaments/target-major')).data.players.map(p=>p.id),[userId]);
  } finally { await srv.stop(); }
});

test("a satellite winner who busts in an organizer's private re-entry event re-enters without an invitation", async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const start = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
    const common = { buyin: 0, fee: 0, gtd: 0, status: 'registering', max_players: 9, starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1 };
    for (const body of [
      { ...common, start_at: start(2), id: 'private-target', name: 'Private Target', mode: 'STANDARD' },
      { ...common, start_at: start(1), id: 'private-sat', name: 'Private Satellite', mode: 'SATELLITE', ticket: 'Private Target', target_tournament_id: 'private-target' },
    ]) assert.equal((await srv.post('/api/admin/tournaments', { token: admin, body })).status, 200);
    const player = await srv.post('/api/auth/register', { body: { login: 'private_sat_winner', nick: 'Private Winner', password: 'secret12' } });
    const userId = player.data.user.id;
    const stranger = await srv.post('/api/auth/register', { body: { login: 'private_stranger', nick: 'Stranger', password: 'secret12' } });

    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const owner = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
      db.prepare("UPDATE tournaments SET private=1, owner_id=? WHERE id IN ('private-target','private-sat')").run(owner);
      db.prepare("UPDATE tournaments SET reentry_max=2 WHERE id='private-target'").run();
      db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(userId);
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
        VALUES(?,?,?,?,?,?,?,?)`).run(userId, 'satellite_win', 'TICKET', 1, 1, 'Private Target ticket', 'satellite:ticket:private-sat', 'private-sat');
      assert.equal(registerSatelliteTarget(db, { userId, sourceTournamentId: 'private-sat' }).status, 'registered');
      // Busting removes the registration row, as the room does.
      db.prepare("DELETE FROM tourney_regs WHERE tournament_id='private-target' AND user_id=?").run(userId);
      db.prepare("UPDATE tournaments SET entrants=entrants-1 WHERE id='private-target'").run();
    } finally { db.close(); }

    const reentered = await srv.post('/api/tournaments/private-target/register', { token: player.data.token, body: {} });
    assert.equal(reentered.status, 200, JSON.stringify(reentered.data));
    const uninvited = await srv.post('/api/tournaments/private-target/register', { token: stranger.data.token, body: {} });
    assert.equal(uninvited.status, 403, 'a player who never entered still needs the invitation');
  } finally { await srv.stop(); }
});

test('an organizer cancelling a target refunds each satellite seat its value in Play Money', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const start = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
    const common = { gtd: 0, status: 'registering', max_players: 9, starting_stack: 10000, blind_speed: 8, late_reg: 0, play_money: 1 };
    for (const body of [
      { ...common, buyin: 1000, fee: 100, start_at: start(2), id: 'cancel-target', name: 'Cancel Target', mode: 'STANDARD' },
      { ...common, buyin: 0, fee: 0, start_at: start(1), id: 'cancel-sat', name: 'Cancel Satellite', mode: 'SATELLITE', ticket: 'Cancel Target', target_tournament_id: 'cancel-target' },
    ]) assert.equal((await srv.post('/api/admin/tournaments', { token: admin, body })).status, 200);
    const player = await srv.post('/api/auth/register', { body: { login: 'cancel_sat_winner', nick: 'Cancel Winner', password: 'secret12' } });
    const userId = player.data.user.id;
    const chips = async () => (await srv.get('/api/me', { token: player.data.token })).data.user.play_chips;

    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const owner = db.prepare("SELECT id FROM users WHERE login='admin'").get().id;
      db.prepare("UPDATE tournaments SET private=1, owner_id=?, payout_curve='gg' WHERE id IN ('cancel-target','cancel-sat')").run(owner);
      db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(userId);
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
        VALUES(?,?,?,?,?,?,?,?)`).run(userId, 'satellite_win', 'TICKET', 1, 1, 'Cancel Target ticket', 'satellite:ticket:cancel-sat', 'cancel-sat');
      assert.equal(registerSatelliteTarget(db, { userId, sourceTournamentId: 'cancel-sat' }).status, 'registered');
    } finally { db.close(); }

    const before = await chips();
    const cancelled = await srv.del('/api/tournaments/host/cancel-target', { token: admin });
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(await chips(), before + 1100, 'the seat is refunded at the target buy-in plus fee');
    const again = await srv.del('/api/tournaments/host/cancel-target', { token: admin });
    assert.notEqual(again.status, 200);
    assert.equal(await chips(), before + 1100, 'refunded once');
  } finally { await srv.stop(); }
});
