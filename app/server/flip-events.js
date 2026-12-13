import {flipPotSummary} from './flip.js';
import {flipFlightClosesAt,flipGoStartsAt} from './flip-flight-clock.js';
import {createFlipSessionStore} from './flip-session.js';

export const isFlipGo=t=>t?.ruleset==='play_flip_go' && !t.chip_economy;
export function createFlipEvents(db,opts){
  const sessions=createFlipSessionStore(db,opts);
  db.exec("CREATE TABLE IF NOT EXISTS flip_event_flights(event TEXT NOT NULL,flight INTEGER NOT NULL,session TEXT UNIQUE NOT NULL,PRIMARY KEY(event,flight));CREATE TABLE IF NOT EXISTS flip_event_tables(event TEXT NOT NULL,flight INTEGER NOT NULL,table_no INTEGER NOT NULL,session TEXT UNIQUE NOT NULL,PRIMARY KEY(event,flight,table_no));CREATE TABLE IF NOT EXISTS flip_event_state(event TEXT PRIMARY KEY,stage TEXT NOT NULL)");
  // flip_event_flights is the historical one-session-per-flight shape. New multi-entry
  // flights use a separate table so old event rows and hand-history joins remain intact.
  const flights=id=>db.prepare(`SELECT session FROM flip_event_flights WHERE event=? UNION ALL SELECT session FROM flip_event_tables WHERE event=? ORDER BY session`).all(id,id);
  const round=id=>1+db.prepare('SELECT count(*) n FROM flip_rounds WHERE session_id=?').get(id).n;
  function start(t){
    const entrants=db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=? ORDER BY rowid').all(t.id).map(r=>r.user_id);
    const multi=db.prepare("SELECT 1 FROM flip_play_entries WHERE tournament_id=? AND status='paid' LIMIT 1").get(t.id);
    if(!multi && (entrants.length<9||entrants.length>18))return false;
    // Keep already booked, pre-flight-selection tournaments on their original terms.
    if(!multi && entrants.length!==9) for(const i of [0,1]){
      if(db.prepare('SELECT 1 FROM flip_event_flights WHERE event=? AND flight=?').get(t.id,i))continue;
      const session=sessions.create(entrants.filter((_,n)=>n%2===i),t.starting_stack);
      db.prepare('INSERT INTO flip_event_flights VALUES(?,?,?)').run(t.id,i,session);
    }
    db.prepare('INSERT OR IGNORE INTO flip_event_state VALUES(?,?)').run(t.id,multi?'multi':entrants.length===9?'skip':'discard');
    db.prepare("UPDATE tournaments SET status='running' WHERE id=? AND status='registering'").run(t.id);
    return true;
  }
  function view(id,uid){
    const st=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(id)?.stage;
    if(st==='skip'||st==='go_skipped'||(st==='go'&&!flights(id).length)){
      const paid=db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id,uid);
      return {stage:paid?'go':'waiting'};
    }
    // Once Go is committed, reconnects follow the durable qualification even
    // if a restored clock still falls inside the last Flip showdown animation.
    const choices=flights(id).flatMap(({session})=>{
      const v=sessions.view(session,uid),p=v.players.find(p=>p.userId===uid);
      if(!p)return [];
      const names=new Map(db.prepare('SELECT p.user_id,u.nick FROM flip_players p JOIN users u ON u.id=p.user_id WHERE p.session_id=?').all(session).map(p=>[p.user_id,p.nick]));
      const stage=st==='go'&&p.state==='qualified'?'go':v.state==='showdown'?'showdown':p.state==='eliminated'?'eliminated':p.state==='qualified'?(st==='go'?'go':'qualified'):'discard';
      const last=db.prepare('SELECT r.round_no,r.results,s.updated_at AS settledAt,s.discard_opens_at AS endsAt FROM flip_rounds r JOIN flip_sessions s ON s.id=r.session_id WHERE r.session_id=? ORDER BY r.round_no DESC LIMIT 1').get(session);
      let showdown,scene;
      if(last){
        const settled=JSON.parse(last.results);
        const seatOf=id=>v.players.find(player=>player.userId===id).seat+1;
        showdown={round:last.round_no,...flipPotSummary(settled),boards:settled.boards.map((board,i)=>({
          cards:board.map(c=>c.r+c.s),awards:Object.entries(settled.gains.filter(g=>g.board===i).reduce((a,g)=>{
            const seat=seatOf(g.id);a[seat]=(a[seat]||0)+g.amount;return a;
          },{})).map(([seat,amount])=>({seat:Number(seat),amount}))
        })),returns:settled.returns.map(r=>({seat:seatOf(r.key),amount:r.amount}))};
        if(stage==='showdown')scene={state:stage,players:v.players.map(player=>({id:player.userId,seat:player.seat,nick:player.userId===uid?'You · '+names.get(uid):names.get(player.userId),stack:player.stack,state:player.state,bonus:0,cards:[]})),showdown:{round:last.round_no,posting:settled.posting?{button:settled.posting.button}:undefined,...flipPotSummary(settled),settledAt:last.settledAt,endsAt:last.endsAt,hands:settled.seats.map(player=>({id:player.id,cards:player.hole.map(c=>c.r+c.s)})),boards:settled.boards.map((board,i)=>({cards:board.map(c=>c.r+c.s),awards:settled.gains.filter(g=>g.board===i).map(g=>({id:g.id,amount:g.amount}))})),returns:settled.returns.map(r=>({id:r.key,amount:r.amount}))}};
      }
      return [{stage,showdown,scene,posting:v.posting,seat:p.seat,nick:names.get(uid),bonus:p.bonus,stack:p.stack,sessionId:session,round:round(session),deadline:v.deadline,discardOpensAt:v.discardOpensAt,submitted:p.discarded!==null,discardIndex:stage==='discard' && p.discarded!=null ? Number(p.discarded) : undefined,hand:stage==='discard'?p.hand:undefined,
        opponents:stage==='discard'?v.players.filter(other=>other.userId!==uid && other.hand).map(({userId,seat,hand,stack,bonus})=>({seat,nick:names.get(userId),hand,stack,bonus})):undefined}];
    });
    if(st==='go'&&choices.some(c=>c.stage==='go'))return choices.find(c=>c.stage==='go');
    return choices.find(c=>c.stage==='discard'&&!c.submitted) || choices.find(c=>c.stage==='discard') || choices.find(c=>c.stage==='showdown') ||
      choices.find(c=>c.stage==='go'||c.stage==='qualified') || choices[0] || {stage:'waiting'};
  }
  function discard(id,uid,body){
    const state=view(id,uid);
    if(state.stage!=='discard'||body.sessionId!==state.sessionId||body.round!==state.round)throw Error('This discard round has closed');
    sessions.discard(state.sessionId,uid,body.index);
    return view(id,uid);
  }
  function tick(t,seatGo){
    const state=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id)?.stage;
    if(!state||state==='go'||state==='go_skipped')return;
    const now=(opts?.clock??Date.now)();
    if(state==='multi'){
      const rows=db.prepare("SELECT flight,user_id AS userId,COUNT(*)*1000 AS stack FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed') GROUP BY flight,user_id ORDER BY flight,user_id").all(t.id);
      // The event-wide field is final only when the last flight has closed.
      // Never undo a previously played qualifier or count stack purchases as players.
      if(now>=flipFlightClosesAt(t,8) && rows.length===9 && rows.every(p=>p.flight===8) && !flights(t.id).length){
        const stacks=new Map();
        for(const p of rows)stacks.set(p.userId,(stacks.get(p.userId)||0)+p.stack);
        if(stacks.size===9){
          seatGo(t,Array.from(stacks,([userId,stack])=>({userId,stack})),{skippedFlip:true});
          db.prepare("UPDATE flip_event_state SET stage='go_skipped' WHERE event=?").run(t.id);
          return;
        }
      }
      for(const flight of new Set(rows.map(p=>p.flight))){
        if(now<flipFlightClosesAt(t,flight)||db.prepare('SELECT 1 FROM flip_event_flights WHERE event=? AND flight=?').get(t.id,flight)||db.prepare('SELECT 1 FROM flip_event_tables WHERE event=? AND flight=?').get(t.id,flight))continue;
        const entrants=rows.filter(p=>p.flight===flight);
        const tableCount=Math.ceil(entrants.length/8);
        db.exec('SAVEPOINT flip_open_flight');
        try {
          // Round-robin groups at the front receive the extra seats. Number
          // the shorter groups first without moving anyone between groups.
          const largerGroups=entrants.length%tableCount;
          for(let tableNo=1;tableNo<=tableCount;tableNo++){
            const group=(tableNo-1+largerGroups)%tableCount;
            const table=entrants.filter((_,index)=>index%tableCount===group);
            const session=sessions.create(table);
            db.prepare('INSERT INTO flip_event_tables(event,flight,table_no,session) VALUES(?,?,?,?)').run(t.id,flight,tableNo,session);
          }
          db.exec('RELEASE flip_open_flight');
        } catch(error) {
          db.exec('ROLLBACK TO flip_open_flight; RELEASE flip_open_flight');
          throw error;
        }
      }
    }
    const refs=flights(t.id);
    if(state!=='skip'){
      const states=refs.map(r=>sessions.advance(r.session));
      for(const r of db.prepare("SELECT f.flight,r.* FROM (SELECT event,flight,session FROM flip_event_flights UNION ALL SELECT event,flight,session FROM flip_event_tables) f JOIN flip_rounds r ON r.session_id=f.session WHERE f.event=? AND NOT EXISTS (SELECT 1 FROM hands h WHERE h.tournament_id=f.event AND h.hand_id=('flip:'||f.session||':'||r.round_no))").all(t.id)){
        const h=JSON.parse(r.results), boards=h.boards.map(b=>b.map(c=>c.r+c.s));
        db.prepare('INSERT INTO hands(hand_id,tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,actions,meta) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(
          'flip:'+r.session_id+':'+r.round_no,t.id,r.round_no,'flip:'+r.session_id,t.name+' · Flip '+r.flight,'holdem',
          JSON.stringify(h.seats.map(p=>({id:p.id,stack:h.winners.find(w=>w.id===p.id)?.stack||0,inHand:true}))),
          boards[0].join(' '),flipPotSummary(h).pot,JSON.stringify({boards,winners:h.gains,returns:h.returns,totalCommitted:h.pot}),
          JSON.stringify(h.discarded.map(p=>({id:p.id,action:'discard',card:p.card.r+p.card.s}))),JSON.stringify({stage:'flip',posting:h.posting,potSemantics:'contested-v1',flight:r.flight,settledSeats:h.seats.map(p=>({id:p.id,kept:p.hole.map(c=>c.r+c.s),purchasedStack:p.purchasedStack,stackBeforeBonus:p.stackBeforeBonus,bonus:p.bonus,committed:p.stack}))}));
      }
      if(states.some(v=>v.state!=='finalized') || (state==='multi' && now<flipGoStartsAt(t)))return;
    }
    const field=state==='skip'?db.prepare('SELECT user_id AS userId FROM tourney_regs WHERE tournament_id=?').all(t.id).map(r=>({...r,stack:t.starting_stack})):refs.flatMap(r=>sessions.finalize(r.session));
    const combined=new Map();
    for(const p of field)combined.set(p.userId,(combined.get(p.userId)||0)+p.stack);
    seatGo(t,Array.from(combined,([userId,stack])=>({userId,stack})),{skippedFlip:state==='skip'});db.prepare("UPDATE flip_event_state SET stage='go' WHERE event=?").run(t.id);
  }
  return {start,view,discard,tick};
}
