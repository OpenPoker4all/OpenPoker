// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer,openFixtureDb } from './test-helpers.js';
import { initSundayCrown, crownWins, crownChampions, recordCrownPlaces, crownLeaderboard, enableSundayCrown, nextSundayCrown, publishSundayCrowns, publicSundayCrowns } from './sunday-crown.js';

test('Sunday Crown keeps Bucharest 20:00 through both clock changes and skips missed editions', () => {
  const next = now => nextSundayCrown('2026-12-20',Date.parse(now));
  assert.equal(next('2026-12-10'),'2026-12-20T18:00:00.000Z');
  assert.equal(next('2026-12-20T18:00Z'),'2026-12-27T18:00:00.000Z');
  assert.equal(next('2027-03-23'),'2027-03-28T17:00:00.000Z');
  assert.equal(next('2027-10-24T17:00Z'),'2027-10-31T18:00:00.000Z');
  assert.throws(()=>nextSundayCrown('2026-12-21',Date.now()));
});

test('Club publishes only its weekly free entry, survives retries and accepts guest registration without charging',async()=>{
  const srv=await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'200',GGPOKER_USAGE_BILLING:'enforce',GGPOKER_ORGANIZER_CHIPS:'enforce'}});
  let db;
  try {
    const admin=await srv.login('admin','admin123');
    const {token,user}= (await srv.post('/api/auth/register',{body:{login:'crown_host',nick:'Crown Host',password:'test-crown-registration'}})).data;
    await srv.post('/api/admin/marketplace/billing/credits',{token:admin,body:{userId:user.id,amountCents:2000,reference:'crown-credit-test'}});
    const sub=await srv.post('/api/marketplace/billing/subscribe',{token,body:{role:'organizer',idempotencyKey:'crown-subscription'}});
    assert.equal(sub.status,200);
    const slug=(await srv.get('/api/marketplace/billing/me',{token})).data.casino.slug;
    const listed=async()=> (await srv.get('/api/tenant?slug='+slug)).data.casino.liveTournaments;
    db=openFixtureDb(srv.dataDir);
    const credits=()=>db.prepare('SELECT balance_cents FROM organizer_billing_accounts WHERE user_id=?').get(user.id).balance_cents;
    const before=credits();
    const hidden=await srv.post('/api/tournaments/host',{token,body:{name:'Hidden event',economy:'play_money',buyin:0,fee:0}});
    assert.equal(hidden.status,200);
    assert.deepEqual(await listed(),[]);
    const now=Date.now();
    enableSundayCrown(db,user.id,'2020-01-05',now);
    enableSundayCrown(db,user.id,'2020-01-05',now);
    const events=await listed();
    assert.equal(events.length,1);
    const [event]=events;
    assert.equal(event.name,'Sunday Crown');
    assert.equal(event.play_money,1);
    assert.equal(event.buyin+event.fee,0);
    assert.equal(publicSundayCrowns(db,user.id+1).length,0);
    const guest=(await srv.post('/api/auth/guest',{body:{}})).data.token;
    const balance=await srv.balance(guest);
    const register=invite=>srv.post('/api/tournaments/'+event.id+'/register',{token:guest,body:{invite}});
    assert.equal((await register('incorrect')).status,403);
    const result=await register(event.clubInvite);
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(await srv.balance(guest),balance);
    assert.equal((await listed())[0].entrants,1);
    publishSundayCrowns(db,Date.parse(event.start_at));
    const both=await listed();
    assert.equal(both.length,2);
    assert.notEqual(both[0].clubInvite,both[1].clubInvite);
    assert.equal(both[1].entrants,0);
    const second=both[1];
    for (const token of [guest,(await srv.post('/api/auth/guest',{body:{}})).data.token]) {
      const entry=await srv.post('/api/tournaments/'+second.id+'/register',{token,body:{invite:second.clubInvite}});
      assert.equal(entry.status,200,JSON.stringify(entry.data));
    }
    srv.makeDue(event.id);
    srv.makeDue(second.id);
    const status=id=>db.prepare('SELECT status FROM tournaments WHERE id=?').get(id)?.status;
    for(let i=0;i<120 && [event,second].some(t=>status(t.id)==='registering');i++)
      await new Promise(resolve=>setTimeout(resolve,100));
    assert.equal(status(event.id),'cancelled');
    assert.equal(status(second.id),'running');
    assert.equal(await srv.balance(guest),balance);
    publishSundayCrowns(db,Date.parse(event.start_at)+1000);
    assert.equal((await listed()).length,1);
    assert.equal(credits(),before);
    const players=db.prepare('SELECT user_id AS id FROM tourney_regs WHERE tournament_id=? ORDER BY user_id').all(second.id);
    assert.equal(players.length,2);
    const runnerUp={id:players[1].id,place:2};
    for (let n=0;n<2;n++) recordCrownPlaces(db,second.id,players[0].id,[runnerUp,{id:999,place:11}]);
    assert.equal(crownLeaderboard(db,user.id),null);
    assert.equal(crownWins(db,players[0].id),0);
    assert.deepEqual(crownChampions(db,user.id),[]);
    db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(second.id);
    const board=(await srv.get('/api/tenant?slug='+slug)).data.casino.crownBoard;
    assert.deepEqual(board.places,players.map(({id},i)=>({place:i+1,nick:db.prepare('SELECT nick FROM users WHERE id=?').get(id).nick})));
    assert.equal(crownLeaderboard(db,user.id+1),null);
    initSundayCrown(db);
    assert.equal(crownWins(db,players[0].id),1);
    assert.equal(crownWins(db,players[1].id),0);
    assert.equal(crownChampions(db,user.id+1),null);
    assert.equal((await srv.get('/api/users/'+players[0].id+'/profile',{token})).data.crownWins,1);
    assert.equal((await srv.get('/api/me/crown',{token})).data.wins,0);
    publishSundayCrowns(db,Date.parse(second.start_at));
    const [next]=await listed();
    db.prepare("UPDATE tournaments SET status='completed',enabled=0 WHERE id=?").run(next.id);
    assert.deepEqual(await listed(),[]);
    const club=(await srv.get('/api/tenant?slug='+slug)).data.casino;
    assert.deepEqual(club.crownBoard,board);
    assert.deepEqual(club.crownChampions,[{nick:board.places[0].nick,start:second.start_at}]);
    db.prepare('DELETE FROM sunday_crown_events WHERE tournament_id=?').run(second.id);
    assert.equal(crownWins(db,players[0].id),1);
  } finally { db?.close();await srv.stop(); }
});
