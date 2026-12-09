import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

test('tournament audit is admin-only, paginated and isolated by tournament_id', async () => {
  const s = await startServer();
  try {
    const admin = await s.login('admin', 'admin123');
    let db = new DatabaseSync(path.join(s.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare("INSERT INTO tournaments(id,name,game,buyin,fee,start_at,status,max_players,format,mode,enabled) VALUES ('audit-a','A','holdem',1,0,datetime('now'),'completed',9,'NLH','STANDARD',1),('audit-b','B','holdem',1,0,datetime('now'),'completed',9,'NLH','STANDARD',1)").run();
    db.prepare("INSERT INTO hands(hand_id,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,actions,meta) VALUES ('ha','audit-a',1,'ta','A','holdem','[]','As Kd',100,'{\"winners\":[{\"id\":1,\"amount\":100,\"cards\":[\"secret\"]}]}','[{\"action\":\"fold\"}]','{}'),('hb','audit-b',1,'tb','B','holdem','[]','2s 3d',200,'{}','[]','{}')").run();
    db.close();
    const anon = await s.get('/api/admin/tournaments/audit-a/audit'); assert.equal(anon.status, 401);
    db = new DatabaseSync(path.join(s.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id) VALUES (1,'tourney_buyin','PLAY',-1,0,'a','audit-a'),(1,'tourney_refund','PLAY',1,0,'b','audit-a')").run(); db.close();
    const out = await s.get('/api/admin/tournaments/audit-a/audit?limit=1&walletLimit=1', { token: admin });
    assert.equal(out.status, 200, JSON.stringify(out.data)); assert.equal(out.data.hands.length, 1); assert.equal(out.data.hands[0].hand_id, 'ha');
    assert.equal(JSON.stringify(out.data).includes('secret'), false);
    assert.equal(out.data.walletPaging.total, 2); assert.equal(out.data.walletEntries.length, 1);
    const second = await s.get('/api/admin/tournaments/audit-a/audit?limit=1&offset=1&walletLimit=1&walletOffset=1', { token: admin });
    assert.equal(second.data.hands.length, 0); assert.equal(second.data.walletEntries.length, 1);
    const plain = await s.post('/api/auth/register', { body: { login: 'audit_plain', nick: 'Audit Plain', password: 'secret12' } });
    assert.equal((await s.get('/api/admin/tournaments/audit-a/audit', { token: plain.data.token })).status, 403);
  } finally { await s.stop(); }
});

test('editing a disabled completed result preserves its numeric disabled flag', async () => {
  const s = await startServer();
  try {
    const token = await s.login('admin', 'admin123');
    const event = {id:'disabled-result',name:'Result',status:'completed',enabled:false,entrants:40,start_at:new Date(Date.now()+3600000).toISOString()};
    assert.equal((await s.post('/api/admin/tournaments',{token,body:event})).status,200);
    const db = new DatabaseSync(path.join(s.dataDir,'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      const stored = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event.id);
      assert.equal(stored.enabled,0);
      assert.equal((await s.post('/api/admin/tournaments',{token,body:{...stored,name:'Renamed result'}})).status,200);
      const edited = db.prepare('SELECT * FROM tournaments WHERE id=?').get(event.id);
      assert.equal(edited.enabled,0);
      assert.equal(edited.entrants,40);
      assert.equal(edited.status,'completed');
    } finally {db.close();}
  } finally {await s.stop();}
});
