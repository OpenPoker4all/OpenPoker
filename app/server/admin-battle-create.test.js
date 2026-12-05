import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';

const admin = srv => srv.login('admin','admin123');

test('SuperAdmin creates only the fixed Play Money Mystery Battle contract',async()=>{
  const srv=await startServer();
  try{
    const token=await admin(srv),start=new Date(Date.now()+3600000).toISOString();
    const made=await srv.post('/api/admin/tournaments',{token,body:{preset:'play_mystery_battle',id:'admin-mystery-battle',name:'Admin Mystery Battle',start_at:start}});
    assert.equal(made.status,200,JSON.stringify(made.data));
    const detail=await srv.get(`/api/tournaments/${made.data.id}`);
    assert.equal(detail.status,200,JSON.stringify(detail.data));
    const row=detail.data.tournament;
    assert.deepEqual({
      name:row.name,game:row.game,buyin:row.buyin,fee:row.fee,gtd:row.gtd,status:row.status,
      max_players:row.max_players,entrants:row.entrants,starting_stack:row.starting_stack,
      blind_speed:row.blind_speed,late_reg:row.late_reg,format:row.format,mode:row.mode,
      bounty:row.bounty,enabled:row.enabled,ruleset:row.ruleset,play_money:row.play_money,
    },{
      name:'Admin Mystery Battle',game:'rush',buyin:92,fee:8,gtd:900,status:'registering',
      max_players:18,entrants:0,starting_stack:1000,blind_speed:1,late_reg:0,format:'NLH',
      mode:'MYSTERY',bounty:0,enabled:1,ruleset:'play_mystery_battle',play_money:1,
    });
    const changed=await srv.post('/api/admin/tournaments',{token,body:{id:made.data.id,name:'Changed',buyin:1,fee:0}});
    assert.equal(changed.status,409,'fixed Battle terms cannot be edited through the generic form');
    assert.equal((await srv.post('/api/admin/tournaments',{token,body:{preset:'play_mystery_battle',id:made.data.id,start_at:start}})).status,409);
  } finally { await srv.stop(); }
});

test('Mystery Battle preset requires SuperAdmin and a future start',async()=>{
  const srv=await startServer();
  try{
    const user=await srv.post('/api/auth/register',{body:{login:'battleuser',nick:'Battle User',password:'battle-user-password'}});
    assert.equal((await srv.post('/api/admin/tournaments',{token:user.data.token,body:{preset:'play_mystery_battle'}})).status,403);
    const token=await admin(srv);
    assert.equal((await srv.post('/api/admin/tournaments',{token,body:{preset:'play_mystery_battle',start_at:new Date(Date.now()-1000).toISOString()}})).status,400);
  } finally { await srv.stop(); }
});
