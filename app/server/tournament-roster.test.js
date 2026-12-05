import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

test('tournament roster searches beyond row 500 and preserves global ranks across pages',async()=>{
  const srv=await startServer();let db;
  try{
    const admin=await srv.login('admin','admin123');
    const id='roster-large';
    assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{id,name:'Roster pagination fixture',buyin:0,fee:0,gtd:0,max_players:1000,status:'registering',start_at:new Date(Date.now()+3600000).toISOString()}})).status,200);
    db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
    db.exec('PRAGMA busy_timeout = 5000');
    db.exec('BEGIN');
    for(let i=1;i<=601;i++){
      const uid=db.prepare('INSERT INTO users(login,nick,password) VALUES(?,?,?) RETURNING id').get('roster'+i,'Roster '+String(i).padStart(3,'0'),'disabled-test-password').id;
      db.prepare('INSERT INTO tourney_regs(tournament_id,user_id) VALUES(?,?)').run(id,uid);
    }
    db.exec('COMMIT');
    const first=await srv.get('/api/tournaments/'+id+'?playersLimit=100');
    assert.equal(first.data.players.length,100);
    assert.deepEqual({...first.data.playersPage,snapshot:undefined},{total:601,matched:601,offset:0,limit:100,hasMore:true,snapshot:undefined});
    const last=await srv.get('/api/tournaments/'+id+'?playersOffset=600&playersLimit=100');
    assert.deepEqual(last.data.players.map(p=>[p.nick,p.rank]),[['Roster 601',601]]);
    assert.equal(last.data.playersPage.hasMore,false);
    assert.equal(last.data.playersPage.snapshot,first.data.playersPage.snapshot);
    const search=await srv.get('/api/tournaments/'+id+'?playersSearch=roster%20601');
    assert.deepEqual(search.data.players.map(p=>[p.nick,p.rank]),[['Roster 601',601]]);
    assert.equal(search.data.playersPage.total,601);assert.equal(search.data.playersPage.matched,1);
    const invalid=await srv.get('/api/tournaments/'+id+'?playersOffset=-7&playersLimit=Infinity');
    assert.equal(invalid.data.players.length,500);assert.equal(invalid.data.playersPage.offset,0);
    db.prepare("UPDATE users SET nick='Changed roster player' WHERE login='roster1'").run();
    const changed=await srv.get('/api/tournaments/'+id+'?playersLimit=100');
    assert.notEqual(changed.data.playersPage.snapshot,first.data.playersPage.snapshot,'Live roster changes invalidate cross-page snapshots');
  }finally{db?.close();await srv.stop();}
});
