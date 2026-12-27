// SPDX-License-Identifier: AGPL-3.0-only
// An event may only advertise the seats it can really fill: 24 tables of 6.
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_TOURNAMENT_PLAYERS as CLIENT_LIMIT, defaultCoreForm } from '../src/lib/coreTournament.ts';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';
import { MAX_TOURNAMENT_PLAYERS } from './tournament-capacity.js';

const later = () => new Date(Date.now() + 3_600_000).toISOString();
const limitOf = (srv, id) => { const db = openFixtureDb(srv.dataDir); try { return db.prepare('SELECT max_players n FROM tournaments WHERE id=?').get(id).n; } finally { db.close(); } };

test('the hosting form offers what the server can seat', () => {
  assert.equal(CLIENT_LIMIT, MAX_TOURNAMENT_PLAYERS);
  assert.equal(defaultCoreForm().max_players, MAX_TOURNAMENT_PLAYERS);
});

test('hosts and administrators cannot promise more seats than an event has', async () => {
  const srv = await startServer();
  try {
    const { data: host } = await srv.post('/api/auth/register', { body: { login: 'field_host', nick: 'Field Host', password: 'secret12' } });
    const admin = await srv.login('admin', 'admin123');
    const legacy = { economy: 'play_money', name: 'Field', buyin: 100, fee: 0, starting_stack: 10000, blind_speed: 8, late_reg: 0, start_at: later() };
    const forms = [['/api/tournaments/host', host.token, legacy], ['/api/tournaments/host', host.token, { ...legacy, type: 'freezeout', table_size: 9 }],
      ['/api/admin/tournaments', admin, { ...legacy, id: 'field-admin', status: 'registering' }]];
    for (const [route, token, body] of forms) {
      const refused = await srv.post(route, { token, body: { ...body, max_players: MAX_TOURNAMENT_PLAYERS + 1, idempotencyKey: crypto.randomUUID() } });
      assert.equal(refused.status, 400, route);
      assert.match(refused.data.error, /whole number from 2 to 144/);
      for (const max_players of [MAX_TOURNAMENT_PLAYERS, undefined]) {
        const made = await srv.post(route, { token, body: { ...body, max_players, idempotencyKey: crypto.randomUUID() } });
        assert.equal(made.status, 200, JSON.stringify(made.data));
        assert.equal(limitOf(srv, made.data.id ?? body.id), MAX_TOURNAMENT_PLAYERS);
      }
    }
  } finally { await srv.stop(); }
});

test('open events saved with a higher limit show the real one after an update; finished and per-flight events keep theirs', async () => {
  const srv = await startServer();
  let again;
  try {
    const db = openFixtureDb(srv.dataDir);
    try {
      const add = db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,start_at,status,max_players,ruleset,play_money,owner_id,private) VALUES (?,?,0,0,?,?,1000,?,1,1,1)`);
      add.run('old-open', 'Old open', later(), 'registering', '');
      add.run('old-done', 'Old done', later(), 'completed', '');
      add.run('old-flip', 'Old flip', later(), 'registering', 'play_flip_go');
    } finally { db.close(); }
    await srv.stop('SIGTERM');
    again = await startServer({ dataDir: srv.dataDir });
    assert.deepEqual(['old-open', 'old-done', 'old-flip', 't1', 'mbr-1'].map((id) => limitOf(again, id)), [144, 1000, 1000, 144, 144]);
  } finally { await (again ?? srv).stop(); }
});

test('an older event can still be saved in admin, and a finished house event reopens with the real limit', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const db = openFixtureDb(srv.dataDir);
    try {
      const add = db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,start_at,status,max_players,ruleset,play_money) VALUES (?,?,0,0,?,?,500,?,1)`);
      add.run('old-done', 'Old done', later(), 'completed', '');
      add.run('old-flip', 'Old flip', later(), 'registering', 'play_flip_go');
      db.prepare("UPDATE tournaments SET status='completed',max_players=1000,start_at=? WHERE id='t2'").run(new Date(Date.now() - 6 * 3_600_000).toISOString());
      const save = (id, over = {}) => srv.post('/api/admin/tournaments', { token: admin, body: { ...db.prepare('SELECT * FROM tournaments WHERE id=?').get(id), name: 'Renamed', ...over } });
      assert.equal((await save('old-done', { max_players: 600 })).status, 400);
      for (const id of ['old-done', 'old-flip']) { const saved = await save(id); assert.equal(saved.status, 200, JSON.stringify(saved.data)); }
      assert.deepEqual([limitOf(srv, 'old-done'), limitOf(srv, 'old-flip')], [144, 500]);
      const reopened = () => db.prepare("SELECT 1 FROM tournaments WHERE id='t2' AND status='registering'").get();
      for (let i = 0; i < 100 && !reopened(); i += 1) await sleep(200);
      assert.ok(reopened(), 'the house event reopened');
      assert.equal(limitOf(srv, 't2'), 144);
    } finally { db.close(); }
  } finally { await srv.stop(); }
});
