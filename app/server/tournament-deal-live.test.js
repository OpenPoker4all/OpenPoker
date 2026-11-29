import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

test('a socket deal survives restart and replay does not credit either wallet twice', async () => {
  let server = await startServer();
  const {dataDir} = server;
  const id = 'icm-final', tableId = 'tourney-' + id;
  const db = new DatabaseSync(join(dataDir,'ggpoker.db'));
  db.exec("PRAGMA busy_timeout=5000");
  const players = [];
  async function joinTable(player) {
    const sock = server.socket(player.token);
    await sock.opened;
    sock.send({type:'join_table',tableId});
    await sock.nextType('joined');
    return sock;
  }
  try {
    const token = await server.login('admin','admin123');
    const created = await server.post('/api/admin/tournaments',{token,body:{
      id,name:id,buyin:100,fee:0,gtd:1000,starting_stack:10000,max_players:6,
      start_at:new Date(Date.now()+3600000).toISOString(),status:'registering',
    }});
    assert.equal(created.status,200);
    for (const login of ['icm_alice','icm_bob']) {
      const {data} = await server.post('/api/auth/register',{body:{login,nick:login,password:'secret12'}});
      const reg = await server.post('/api/tournaments/'+id+'/register',{token:data.token});
      assert.equal(reg.status,200);
      players.push(data);
    }
    server.makeDue(id);
    assert.equal((await server.post('/api/tournaments/'+id+'/play',{token:players[0].token})).status,200);
    const socket = await joinTable(players[0]);
    const first = await socket.next(m=>m.state?.canDeal || (m.state?.actor != null && m.state.actor === players[0].user.id),30000);
    if (!first.state.canDeal) {
      socket.send({type:'action',tableId,action:'fold',handNo:first.state.handNo,turnNo:first.state.turnNo});
      await socket.next(m=>m.state?.canDeal);
    }
    // Exercise the owner checkpoint policy without funding a Cash Chip wallet.
    db.prepare('UPDATE tournaments SET chip_economy=1 WHERE id=?').run(id);
    socket.send({type:'deal_request',tableId});
    const {state} = await socket.next(m=>m.state?.icmDeal?.status==='voting');
    const checkpoint = JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id).state);
    assert.equal(checkpoint.deal.status,'voting');
    assert.equal(checkpoint.chipRevision,0);
    db.prepare('UPDATE tournaments SET chip_economy=0 WHERE id=?').run(id);
    const vote = {type:'deal_vote',tableId,id:state.icmDeal.id,accept:true};
    socket.send(vote);
    await socket.next(m=>m.state?.icmDeal?.accepted);
    await server.stop();
    server = await startServer({dataDir});
    const second = await joinTable(players[1]);
    second.send(vote);
    await second.next(m=>m.state?.icmDeal?.status==='made');
    const awards = () => db.prepare("SELECT user_id, amount FROM transactions WHERE tournament_id=? AND reference LIKE 'deal:%' ORDER BY user_id").all(id);
    const paid = awards();
    assert.equal(paid.length,2);
    assert.equal(paid.reduce((sum,p)=>sum+p.amount,0),950);
    await server.stop();
    // Simulate losing the final snapshot after both individual wallet writes.
    const snapshot = JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id).state);
    snapshot.deal.status='settling';
    db.prepare('UPDATE tourney_state SET state=? WHERE tournament_id=?').run(JSON.stringify(snapshot),id);
    server = await startServer({dataDir});
    const replay = await joinTable(players[0]);
    await replay.next(m=>m.state?.icmDeal?.status==='made',12000);
    assert.deepEqual(awards(),paid);
  } finally { db.close(); await server.stop(); }
});
