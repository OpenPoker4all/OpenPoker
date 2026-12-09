import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer, sleep } from './test-helpers.js';

test('admin binds an empty future managed target-stack satellite and preserves its rules', async () => {
  const srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    await sleep(500);
    const admin = await srv.login('admin', 'admin123');
    const list = await srv.get('/api/admin/tournaments', { token: admin });
    const source = list.data.tournaments.find(t => t.managed_rotation_format === 'target' && t.status === 'registering' && Date.parse(t.start_at) > Date.now()+300000);
    assert.ok(source, 'managed target-stack source');
    const target = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: 'admin-bind-target', name: 'Admin Bind Target', buyin: 0, fee: 0, gtd: 0,
      start_at: new Date(Date.parse(source.start_at) + 3600000).toISOString(), status: 'registering', max_players: 9,
      starting_stack: 10000, blind_speed: 8, late_reg: 0, mode: 'STANDARD', play_money: 1,
    }});
    assert.equal(target.status, 200, JSON.stringify(target.data));
    const before = await srv.get('/api/admin/tournaments', { token: admin });
    const beforeSource = before.data.tournaments.find(t => t.id === source.id);
    const bound = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { token: admin, body: { target_tournament_id: 'admin-bind-target' } });
    assert.deepEqual(bound.data, { id: source.id, target_tournament_id: 'admin-bind-target' });
    const after = (await srv.get('/api/admin/tournaments', { token: admin })).data.tournaments.find(t => t.id === source.id);
    for (const field of ['ticket','ruleset','mode','status','start_at','entrants','starting_stack','buyin','fee']) assert.equal(after[field], beforeSource[field], field);
    assert.equal(after.target_tournament_id, 'admin-bind-target');
    const unbound = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { token: admin, body: { target_tournament_id: null } });
    assert.equal(unbound.status, 200);
    assert.equal((await srv.get('/api/admin/tournaments', { token: admin })).data.tournaments.find(t => t.id === source.id).target_tournament_id, null);
    const unauth = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { body: { target_tournament_id: 'admin-bind-target' } });
    assert.equal(unauth.status, 401);
    const member = await srv.post('/api/auth/register', { body: { login: 'bind_member', nick: 'Bind Member', password: 'secret12' } });
    const forbidden = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { token: member.data.token, body: { target_tournament_id: 'admin-bind-target' } });
    assert.equal(forbidden.status, 403);
    const badType = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { token: admin, body: { target_tournament_id: 123 } });
    assert.equal(badType.status, 400);
  } finally { await srv.stop(); }
});

test('managed binding rejects a booked source and ineligible targets', async () => {
  const srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    await sleep(500);
    const admin = await srv.login('admin', 'admin123');
    const list = await srv.get('/api/admin/tournaments', { token: admin });
    const source = list.data.tournaments.find(t => t.managed_rotation_format === 'target' && t.status === 'registering' && Date.parse(t.start_at) > Date.now()+300000);
    assert.ok(source);
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try { db.prepare('UPDATE tournaments SET entrants=1 WHERE id=?').run(source.id); } finally { db.close(); }
    const response = await srv.post(`/api/admin/tournaments/${encodeURIComponent(source.id)}/satellite-target`, { token: admin, body: { target_tournament_id: 'missing' } });
    assert.equal(response.status, 409);
    assert.equal(response.data.code, 'satellite_target_booked');
  } finally { await srv.stop(); }
});

test('ordinary satellite is not eligible for managed binding', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id:'ordinary-sat', name:'Ordinary', buyin:0, fee:0, start_at:new Date(Date.now()+3600000).toISOString(), status:'registering', max_players:2, starting_stack:1000, blind_speed:8, late_reg:0, mode:'SATELLITE', ticket:'target_stack:1800', play_money:1,
    }});
    assert.equal(made.status, 200);
    const response = await srv.post('/api/admin/tournaments/ordinary-sat/satellite-target', { token: admin, body: { target_tournament_id: null } });
    assert.equal(response.status, 404);
    assert.equal(response.data.code, 'satellite_target_not_managed');
  } finally { await srv.stop(); }
});

