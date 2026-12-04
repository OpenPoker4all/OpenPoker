import {flipPotSummary} from './flip.js';
import {flipBonus} from './flip-bonus.js';
// Read-only Flip views. Never return the session's predealt boards or deck.
export function flipSpectator(db,event,selected){
 const stage=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(event)?.stage;
 if(!stage || stage.startsWith('go'))return null;
 const refs=db.prepare(`SELECT flight,table_no,session FROM flip_event_tables WHERE event=?
 UNION ALL SELECT flight+1 AS flight,1 AS table_no,session FROM flip_event_flights WHERE event=? ORDER BY flight,table_no`).all(event,event);
 const tables=refs.map(t=>({...t,players:db.prepare("SELECT count(*) n FROM flip_players WHERE session_id=? AND state='active'").get(t.session).n}));
 const table=selected?tables.find(t=>t.session===selected):tables.find(t=>t.players>1)||tables.find(t=>t.players>0)||tables.find(t=>db.prepare("SELECT 1 FROM flip_sessions WHERE id=? AND state='finalized' AND discard_opens_at>?").get(t.session,new Date().toISOString()));
 if(!table)return {tables:[],table:null};
 const session=db.prepare('SELECT state,deadline,hand_metadata,discard_opens_at,updated_at FROM flip_sessions WHERE id=?').get(table.session);
 if(session.discard_opens_at&&Date.now()<Date.parse(session.discard_opens_at))session.state='showdown';
 const players=db.prepare(`SELECT p.user_id AS id,u.nick,p.seat,p.stack,p.state,p.hand,p.purchased_stack FROM flip_players p JOIN users u ON u.id=p.user_id WHERE p.session_id=? ORDER BY p.seat`).all(table.session).map(({hand,purchased_stack,...p})=>{const cards=session.state==='discard'&&p.state==='active'?JSON.parse(hand):[];const bonus=cards.length===3?flipBonus(cards,purchased_stack):0;return {...p,stack:p.stack+bonus,bonus,cards};});
 const last=db.prepare('SELECT round_no,results FROM flip_rounds WHERE session_id=? ORDER BY round_no DESC LIMIT 1').get(table.session);
 let showdown=null;
 if(last){const r=JSON.parse(last.results);showdown={settledAt:session.updated_at,endsAt:session.discard_opens_at,round:last.round_no,posting:r.posting?{button:r.posting.button}:undefined,...flipPotSummary(r),hands:(r.seats||[]).map(p=>({id:p.id,cards:p.hole.map(c=>c.r+c.s)})),boards:r.boards.map((cards,i)=>({cards:cards.map(c=>c.r+c.s),awards:r.gains.filter(g=>g.board===i).map(g=>({id:g.id,amount:g.amount}))})),returns:r.returns.map(r=>({id:r.key,amount:r.amount}))};}
 const {hand_metadata,discard_opens_at,updated_at,...publicSession}=session;
 const posting=session.state==='discard' && hand_metadata?JSON.parse(hand_metadata):undefined;
 return {tables,table:{...table,...publicSession,discardOpensAt:session.state==='discard'?discard_opens_at:undefined,posting,players,showdown}};
}

export function flipLobbyTables(db,event){
 const stage=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(event)?.stage;
 if(!stage||stage.startsWith('go'))return null;
 // One event-scoped read, independent of table count. Do not parse settled hands.
 const rows=db.prepare(`WITH refs AS (
  SELECT flight,table_no,session FROM flip_event_tables WHERE event=?
  UNION ALL SELECT flight+1,1,session FROM flip_event_flights WHERE event=?
 ) SELECT r.*,s.state AS session_state,p.user_id,p.stack,p.state,p.hand,p.purchased_stack
 FROM refs r JOIN flip_sessions s ON s.id=r.session AND (s.state!='finalized' OR s.discard_opens_at>?)
 LEFT JOIN flip_players p ON p.session_id=r.session ORDER BY r.flight,r.table_no,p.seat`).all(event,event,new Date().toISOString());
 const tables=new Map();
 for(const p of rows){
  let table=tables.get(p.session);
  if(!table){table={id:'flip:'+p.session,flipSession:p.session,index:tables.size+1,flight:p.flight,players:0,seats:8,largest:0,smallest:Infinity};tables.set(p.session,table);}
  if(p.user_id==null||!['active','qualified'].includes(p.state))continue;
  if(p.state==='active')table.players++;
  const cards=p.session_state==='discard'&&p.state==='active'?JSON.parse(p.hand):[];
  const stack=p.stack+(cards.length===3?flipBonus(cards,p.purchased_stack):0);
  table.largest=Math.max(table.largest,stack);table.smallest=Math.min(table.smallest,stack);
 }
 return [...tables.values()].map(t=>({...t,smallest:Number.isFinite(t.smallest)?t.smallest:0}));
}
