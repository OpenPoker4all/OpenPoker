import fs from 'node:fs';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {startServer,sleep} from '../../app/server/test-helpers.js';
const satellite = true;
const srv=await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'1000'}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db'), event='audit-target', api='/api/tournaments/'+event;
db.exec('PRAGMA busy_timeout = 5000');
const roster=['Atlas','Birch','Cedar','Delta','Ember','Flint'];
let sockets=[],frames=[],seen=new Map(),events=[],errors=[];
try {
 db.prepare("INSERT INTO tournaments(id,name,game,format,mode,ruleset,ticket,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg) VALUES(?,?,?,?,?,'play_target_satellite','target_stack:18000',1000,0,0,?,'registering',60,0,10000,10,30)").run(event,event,'holdem','NLH','SATELLITE',new Date(Date.now()+3600000).toISOString());
 const entrants=[];
 for(const [i,name] of roster.entries()){
  const r=await srv.post('/api/auth/register',{body:{login:'botshow'+i,nick:name,password:'fixture-password-11'}});assert.equal(r.status,200,JSON.stringify(r.data));
  const {token,user}=r.data;db.prepare('UPDATE users SET balance=5000*100 WHERE id=?').run(user.id);
  assert.equal((await srv.post(api+'/register',{token})).status,200); entrants.push({id:user.id,token,name,tickets:user.tickets});
 }
 db.prepare("UPDATE tournaments SET start_at=?,late_reg=0 WHERE id=?").run(new Date(Date.now()-5000).toISOString(),event);
 for(const e of entrants){
  const sock=srv.socket(e.token);sockets.push(sock);await sock.opened;const acted=new Set(); let assigned=null;
  sock.ws.on('message',raw=>{const m=JSON.parse(raw);
   if(m.type==='error'){errors.push(m.error);return}
   if(m.type==='table_move'){assigned=m.tableId;sock.send({type:'join_table',tableId:m.tableId});return}
   const st=m.state;if(m.type!=='state'||!st?.tournament || st.id!==assigned)return;
   const players=st.players.filter(p=>!p.empty).map(p=>({name:p.nick,stack:p.stack,action:p.lastAction,folded:p.folded,seat:p.seat,cards:p.reveal && !p.isMe ? p.cards:[] }));
   const frame={table:st.id,hand:st.handNo,street:st.street,board:st.board,pot:st.pot,seats:st.players.length,players};
   const signature=JSON.stringify(frame);
   if(seen.get(st.id)!==signature){frames.push(frame);seen.set(st.id,signature)}
   const key=[st.id,st.handNo,st.turnNo].join(':');if(st.actor===e.id&&!acted.has(key)){
    acted.add(key);sock.send({type:'action',action:'allin',tableId:st.id,handNo:st.handNo,turnNo:st.turnNo});
   }
  });
  const r=await srv.post(api+'/play',{token:e.token});assert.equal(r.status,200,JSON.stringify(r.data));assigned=r.data.tableId;sock.send({type:'join_table',tableId:r.data.tableId});
 }
 for(let i=0;i<850;i++){
  await sleep(240); if(i%40===0) console.log('Observed states',frames.length,'latest hand',frames.at(-1)?.hand);
  if(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status==='completed')break;
 }
 const tx=db.prepare('SELECT u.nick AS name,t.kind,t.amount,t.currency FROM transactions t JOIN users u ON u.id=t.user_id WHERE t.tournament_id=? ORDER BY t.id').all(event);
 const sum=k=>tx.filter(x=>k.includes(x.kind)).reduce((s,x)=>s+x.amount,0);
 const hands=db.prepare("SELECT COUNT(*) n FROM hands WHERE table_id LIKE ?").get('tourney-'+event+'%').n;
 const champion=tx.find(x=>x.kind==='tourney_win')?.name;
 const result={champion,hands,entries:entrants.length,prizes:sum(['tourney_payout','tourney_win']),bounties:sum(['bounty','pko_winner_bounty']),bubble:sum(['bubble_protection']),errors,tx,frames,roster};

 assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(event).status,'completed');
 assert.equal(db.prepare('SELECT count(*) n FROM tourney_regs WHERE tournament_id=?').get(event).n,0,'finished satellite leaves no reusable entries');
 assert.equal(result.prizes,satellite?0:10000);
 const handRows=db.prepare('SELECT hand_no,table_id,board,pot,actions,result,meta FROM hands WHERE tournament_id=? ORDER BY id').all(event);
 const awards=handRows.flatMap(h=>JSON.parse(h.meta).qualification?.awards||[]);
 assert.ok(awards.length>0);assert.equal(awards.length,new Set(awards).size);
 for(const e of entrants)assert.equal(db.prepare('SELECT tickets FROM users WHERE id=?').get(e.id).tickets,e.tickets+Number(awards.includes(e.id)));
 assert.equal(tx.filter(x=>x.kind==='satellite_win').length,awards.length);
 assert.equal(tx.filter(x=>x.kind==='tourney_buyin').length,6);
 assert.ok(tx.filter(x=>x.kind==='tourney_buyin').every(x=>x.currency==='PLAY' && x.amount===-1000));
 assert.deepEqual(errors,[]);if(process.env.REPLAY_PATH) fs.writeFileSync(process.env.REPLAY_PATH,JSON.stringify({...result,handRows,qualifiers:awards}));console.log(JSON.stringify({hands,entries:6,qualified:awards.length,closed:true}));
} finally {await Promise.all(sockets.map(s=>s.close()));db.close();await srv.stop();fs.rmSync(srv.dataDir,{recursive:true,force:true});}
