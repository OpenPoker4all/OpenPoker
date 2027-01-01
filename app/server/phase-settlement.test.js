// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { openFixtureDb, startServer } from './test-helpers.js';
import { claimPhaseEntries, phaseRunKey, recordPhaseFunding, recordPhaseQualifier } from './gg-tournament-catalog.js';

async function fixture(t) {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  const db = openFixtureDb(srv.dataDir);
  t.after(async () => { db.close(); await srv.stop(); });
  const account = async nick => (await srv.post('/api/auth/register', {
    body: { login: nick, nick, password: 'flight-testing-only' },
  })).data;
  const owner = await account('Host'), player = await account('Aster'), other = await account('Birch');
  const host = async opts => {
    const r = await srv.post('/api/tournaments/host', { token: owner.token, body: {
      type: 'freezeout', name: 'Spring Cup', economy: 'play_money', buyin: 1000, fee: 100, starting_stack: 10000,
      start_at: new Date(Date.now() + 3600000).toISOString(), ...opts,
    } });
    assert.equal(r.status, 200, r.data.error);
    return r.data;
  };
  const { id, final_id: final, phase_group: group } = await host({
    multi_day: true, final_start_at: new Date(Date.now() + 86400000).toISOString(), day1_carry_mode: 'combine',
  });
  const b = (await host({ name: 'Spring Cup B', phase_target_id: final })).id;
  function qualify(source, who, stack) {
    db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(source);
    const run = db.prepare('SELECT start_at FROM tournaments WHERE id=?').get(source);
    const flight = { phaseGroup: group, sourceTournamentId: source, sourceRun: run.start_at };
    recordPhaseQualifier(db, { ...flight, userId: who.user.id, nick: who.user.nick, stack });
    recordPhaseFunding(db, { ...flight, amount: 2000 });
  }
  qualify(id, player, 20000);
  return { srv, db, id, final, group, b, player, other, owner, qualify, path: '/api/tournaments/' + final };
}

test('a due private final waits for an active Day 1 flight on both scheduler and play paths', async t => {
  const { srv, db, final, group, b, player, path } = await fixture(t);
  db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(b);
  db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now()-1000).toISOString(), final);
  await new Promise(resolve => setTimeout(resolve, 350));
  const result = await srv.post(path+'/play', { token: player.token });
  assert.equal(result.status, 409);
  assert.match(result.data.error, /Day 1/);
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(final).status,'registering');
  assert.equal(db.prepare('SELECT claimed_by FROM tournament_phase_funding WHERE phase_group=?').get(group).claimed_by,null);
});

test('host and Admin cannot remove the only final that holds flight funds', async t => {
  const { srv, db, final, b, player, owner, qualify } = await fixture(t);
  qualify(b, player, 25000);
  const admin = await srv.login('admin','admin123');
  assert.equal((await srv.del('/api/tournaments/host/'+final, { token: owner.token })).status,409);
  assert.equal((await srv.post('/api/admin/tournaments/'+final+'/cancel', { token: admin, body: {} })).status,409);
  assert.equal((await srv.post('/api/admin/tournaments', { token: admin, body: {id:final,delete:true} })).status,409);
  const event = db.prepare('SELECT * FROM tournaments WHERE id=?').get(final);
  claimPhaseEntries(db, event.phase_group, phaseRunKey(event));
  db.prepare("UPDATE tournaments SET status='running', extra_prize_pool=4000 WHERE id=?").run(final);
  const live = (await srv.get('/api/tournaments/'+final, { token: player.token })).data;
  assert.deepEqual([live.tournament.entrants,live.prizePool],[1,4000]);
  assert.equal((await srv.post('/api/admin/tournaments/'+final+'/cancel', { token: admin, body: {} })).status,409);
  assert.equal(db.prepare('SELECT enabled FROM tournaments WHERE id=?').get(final).enabled,1);
});

test('a pending final counts each qualifier once and shows carried stacks and net funding', async t => {
  const { srv, db, final, b, player, qualify, path } = await fixture(t);
  qualify(b, player, 25000);
  for (const [mode, stack] of [['combine',45000],['best',25000]]) {
    db.prepare('UPDATE tournaments SET day1_carry_mode=? WHERE id=?').run(mode,final);
    const { data } = await srv.get(path,{ token: player.token });
    assert.equal(data.tournament.entrants,1);
    assert.deepEqual(data.players.map(p=>[p.id,p.stack]),[[player.user.id,stack]]);
    assert.equal(data.stacks.average,stack);
    assert.equal(data.prizePool,4000);
    const list = (await srv.get('/api/tournaments',{token:player.token})).data;
    const row = list.tournaments.find(t=>t.id===final);
    assert.deepEqual([row.entrants,row.prizePool],[1,4000]);
  }
});

test('private final results stay visible only to this run’s participants after claims are cleared', async t => {
  const { srv, db, final, player, other, path, group } = await fixture(t);
  db.prepare('DELETE FROM tournament_phase_qualifiers WHERE phase_group=?').run(group);
  db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(final);
  const save = db.prepare('INSERT INTO tournament_final_standings(tournament_id,run_id,result,finished_at) VALUES (?,?,?,?)');
  const run = db.prepare('SELECT run_id FROM tournaments WHERE id=?').get(final).run_id;
  for (const [who,key] of [[player,run],[other,'old-run']]) {
    save.run(final,key,JSON.stringify({players:[{id:who.user.id,rank:1,payout:4000}],payouts:[{place:1,amount:4000}]}),Date.now());
  }
  for(const [who,expected] of [[player,200],[other,404]]) {
    const detail = await srv.get(path,{ token:who.token });
    assert.equal(detail.status,expected);
    if (expected === 200) assert.equal(detail.data.tournament.entrants,1);
    const list = (await srv.get('/api/tournaments',{token:who.token})).data;
    assert.equal(list.tournaments.some(t=>t.id===final),expected===200);
  }
});

test('a Day 1 qualifier reconnecting to a retired flight gets their stack and final link', async t => {
  const {srv, db, id, final, owner, qualify} = await fixture(t);
  qualify(id, owner, 17000);
  const tableId = 'tourney-' + id;
  db.prepare('INSERT INTO hands(hand_no,table_id,tournament_id) VALUES(1,?,?)').run(tableId,id);
  const socket = srv.socket(owner.token);
  try {
    await socket.opened;
    socket.send({type:'join_table',tableId});
    const message = await socket.next(m=>['tournament_finish','error','joined'].includes(m.type));
    assert.equal(message.type, 'tournament_finish');
    assert.equal(message.finish.finish, 'Qualified');
    assert.equal(message.finish.carriedStack,17000);
    assert.equal(message.finish.finalId,final);
  } finally { await socket.close(); }
});
