import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rm } from 'node:fs/promises';
import { startServer, sleep } from './test-helpers.js';

test('a recovered four-handed bubble settles one protected entry, every bounty and all prizes to PLAY', {timeout:90000}, async context => {
  let server = await startServer();
  const dir = server.dataDir;
  const db = new DatabaseSync(path.join(dir,'ggpoker.db'));
  context.after(async () => { await server.stop(); db.close(); await rm(dir,{recursive:true,force:true}); });
  const event = 'play-short-deck-bounty';
  const ids = [];
  for (let i=0; i<10; i++) {
    const {data} = await server.post('/api/auth/register',{body:{login:'sd_finish_'+i,nick:'Deck'+i,password:'test-cards-01234'}});
    ids.push(data.user.id);
    db.prepare('UPDATE users SET balance=5000*100 WHERE id=?').run(data.user.id);
    assert.equal((await server.post('/api/tournaments/'+event+'/register',{token:data.token})).status,200);
  }
  await server.stop();
  // Six previous eliminations; the four survivors carry the unpaid halves.
  const tableId = 'tourney-'+event;
  db.prepare("UPDATE tournaments SET status='running',start_at=?,late_reg=0 WHERE id=?")
    .run(new Date(Date.now()-3600000).toISOString(),event);
  const finished = ids.slice(4).map((id,i) => ({id,nick:'Deck'+(i+4),tableId,place:10-i,payout:0,entryNumber:1}));
  for (const {id} of finished) db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(event,id);
  const heads=[1250,750,750,750];
  const players=ids.slice(0,4).map((id,seat)=>({id,nick:'Deck'+seat,seat,bounty:heads[seat],stack:1,away:true,sittingOut:true}));
  const state={version:1,level:8,entrants:10,finalTable:true,finished,flights:[{index:1,id:tableId,players}]};
  db.prepare('INSERT OR REPLACE INTO tourney_state(tournament_id,state) VALUES (?,?)').run(event,JSON.stringify(state));
  server=await startServer({dataDir:dir});
  for(let i=0;i<250 && db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status!=='completed';i++) await sleep(250);
  assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status,'completed');
  const tx=db.prepare("SELECT * FROM transactions WHERE tournament_id=? AND amount>0").all(event);
  assert.ok(tx.every(row=>row.currency==='PLAY'));
  assert.deepEqual(tx.filter(x=>x.kind==='bubble_protection').map(x=>x.amount),[1080]);
  assert.equal(tx.filter(x=>['tourney_win','tourney_payout'].includes(x.kind)).reduce((s,x)=>s+x.amount,0),80000);
  assert.equal(tx.filter(x=>['bounty','pko_winner_bounty'].includes(x.kind)).reduce((s,x)=>s+x.amount,0),3500);
  assert.equal(tx.filter(x=>x.kind==='pko_winner_bounty').length,1);
});
