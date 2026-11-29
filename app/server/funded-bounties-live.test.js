// SPDX-License-Identifier: AGPL-3.0-only
import { DatabaseSync } from "node:sqlite";
import { join } from "node:path";
import test from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import { startServer } from './test-helpers.js';

test('paid registrations fund separate PKO heads and regular prizes in the live lobby and table', async () => {
  const srv = await startServer();
  let socket;
  try {
    const owner = await srv.login('DansiDanutz', 'ggpoker');
    const player = await srv.login('admin', 'admin123');
    const post = async (path, token, body = {}) => {
      const r = await srv.post(path,{token,body});
      assert.equal(r.status,200,JSON.stringify(r.data)); return r.data;
    };
    const {id} = await post('/api/tournaments/host',owner,{name:'PKO fixture', mode:'BOUNTY',buyin:100,fee:10});
    const path = '/api/tournaments/'+id;
    const {invite} = await post(path+'/invite',owner);
    for (const token of [player,owner]) await post(path+'/register',token,{invite});
    srv.makeDue(id);
    const {tableId} = await post(path+'/play',player);
    const lobby = (await srv.get(path,{token:player})).data;
    assert.equal(lobby.prizePool,100);
    assert.deepEqual(lobby.players.map(p=>p.bounty),[50,50]);
    socket = srv.socket(player); await socket.opened;
    socket.send({type:'join_table',tableId});
    const {state} = await socket.nextType('state');
    assert.deepEqual(state.players.filter(s=>s.id).map(s=>s.bounty),[50,50]);
  } finally { if(socket) await socket.close(); await srv.stop(); rmSync(srv.dataDir,{recursive:true,force:true}); }
});

for (const mode of ['BOUNTY', 'MYSTERY']) {
  test(`${mode} pays a complete heads-up event from two entry receipts`, async () => {
    const srv = await startServer();
    try {
      const owner = await srv.login('DansiDanutz', 'ggpoker');
      const admin = await srv.login('admin', 'admin123');
      const id = 'forced-all-in';
      const path = '/api/tournaments/' + id;
      const post = async (route, token, body = {}) => {
        const r = await srv.post(route, { token, body });
        assert.equal(r.status, 200, JSON.stringify(r.data));
      };
      // Both one-chip stacks post all-in. No timers for player decisions or rigged cards.
      await post('/api/admin/tournaments', admin, { id, name:'Bounty final', mode, buyin:100,
        fee:10, max_players:2, starting_stack:1, start_at:new Date(Date.now()+3600000).toISOString() });
      for (const token of [owner,admin]) await post(path+'/register',token);
      srv.makeDue(id);
      await post(path+'/play',admin);
      const db = new DatabaseSync(join(srv.dataDir,'ggpoker.db'), {readOnly:true});
      try {
        if (mode === 'MYSTERY') {
          const detail = (await srv.get(path)).data;
          assert.equal(detail.envelopesRemaining,2);
          assert.equal(detail.envelopes.reduce((a,b)=>a+b,0),100);
        }
        const status = db.prepare('SELECT status FROM tournaments WHERE id=?');
        const deadline = Date.now()+45000;
        while (status.get(id).status !== 'completed' && Date.now()<deadline) {
          await new Promise(resolve=>setTimeout(resolve,150));
        }
        assert.equal(status.get(id).status,'completed');
        const amounts = db.prepare('SELECT amount FROM transactions WHERE tournament_id=? AND kind=? ORDER BY id');
        const bounty = amounts.all(id,mode==='MYSTERY'?'mystery_bounty':'bounty').map(x=>x.amount);
        assert.equal(bounty.length,2,'knockout and champion credits');
        assert.equal(bounty[0]+bounty[1],100);
        if (mode==='BOUNTY') assert.deepEqual(bounty,[25,75]);
        assert.equal(amounts.all(id,'tourney_win')[0].amount+amounts.all(id,'tourney_payout')[0].amount,100);
      } finally { db.close(); }
    } finally { await srv.stop(); rmSync(srv.dataDir,{recursive:true,force:true}); }
  });
}
