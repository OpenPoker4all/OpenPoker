import { flipBonus } from './flip-bonus.js';
import { randomInt,randomUUID } from 'node:crypto';
import {resolveFlipBoards,discardOne,timedFlipDiscard,dealFlipBoards} from './flip.js';
import {makeDeck,shuffle} from './poker.js';
import {flipPosting,flipPostingLevel,nextFlipButton} from './flip-posts.js';
const stamp = (clock) => new Date(clock()).toISOString();

export function createFlipSessionStore(db, { clock = Date.now, discardMs = 30_000, showdownMs, initialButton } = {}) {
  db.exec(`CREATE TABLE IF NOT EXISTS flip_sessions(id TEXT PRIMARY KEY, state TEXT NOT NULL, deadline TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL, boards TEXT NOT NULL DEFAULT '[]', hand_metadata TEXT, discard_opens_at TEXT);
    CREATE TABLE IF NOT EXISTS flip_rounds(session_id TEXT NOT NULL, round_no INTEGER NOT NULL, boards TEXT NOT NULL, discards TEXT NOT NULL, results TEXT NOT NULL, PRIMARY KEY(session_id,round_no));
    CREATE TABLE IF NOT EXISTS flip_players(session_id TEXT NOT NULL, user_id INTEGER NOT NULL, seat INTEGER NOT NULL, hand TEXT NOT NULL, discarded TEXT, stack INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'active', PRIMARY KEY(session_id,user_id), UNIQUE(session_id,seat));`);
  // Existing sessions retain their original terms: no purchase baseline was recorded.
  if (!db.prepare('PRAGMA table_info(flip_players)').all().some(c => c.name === 'purchased_stack'))
    db.exec('ALTER TABLE flip_players ADD COLUMN purchased_stack INTEGER NOT NULL DEFAULT 0');
  if (!db.prepare('PRAGMA table_info(flip_sessions)').all().some(c => c.name === 'hand_metadata'))
    db.exec('ALTER TABLE flip_sessions ADD COLUMN hand_metadata TEXT');
  if (!db.prepare('PRAGMA table_info(flip_sessions)').all().some(c => c.name === 'discard_opens_at'))
    db.exec('ALTER TABLE flip_sessions ADD COLUMN discard_opens_at TEXT');
  const read = (id) => db.prepare('SELECT * FROM flip_sessions WHERE id=?').get(id);
  const players = (id) => db.prepare('SELECT * FROM flip_players WHERE session_id=? ORDER BY seat').all(id);
  const view = (id, userId) => {
    const s = read(id); if (!s) return null;
    const field = players(id);
    const holding=s.discard_opens_at!==null&&clock()<Date.parse(s.discard_opens_at);
    const state=holding?'showdown':s.state;
    const atTable = state === 'discard' && field.some(p => p.user_id === userId && p.state === 'active');
    const ps = field.map((p) => ({ userId: p.user_id, seat: p.seat, stack: p.stack, bonus: atTable && p.state === 'active' ? flipBonus(JSON.parse(p.hand),p.purchased_stack) : undefined, state: p.state, discarded: p.user_id === userId ? p.discarded : !!p.discarded, hand: atTable && p.state === 'active' ? JSON.parse(p.hand) : undefined }));
    return { id, state, deadline: s.deadline, discardOpensAt: holding ? undefined : s.discard_opens_at, players: ps, ...(holding||s.hand_metadata===null?{}:{posting:JSON.parse(s.hand_metadata)}) };
  };
  function create(field, initialStack = 1000) {
    const userIds = field.map(p => p.userId ?? p);
    const stacks = field.map(p => p.stack ?? initialStack);
    if (!Array.isArray(userIds) || userIds.length > 9 || userIds.length < 1 || new Set(userIds).size !== userIds.length || stacks.some(n=>!Number.isSafeInteger(n)||n<1) || !Number.isSafeInteger(initialStack) || initialStack<=0) throw new Error('Flip session needs at least two players');
    const id = randomUUID(), created=clock(), now = new Date(created).toISOString(), deadline = new Date(clock() + discardMs).toISOString(), deck = shuffle(makeDeck());
    const boards=dealFlipBoards(deck,field.length);
    const dealt=userIds.map((userId,seat)=>({userId,seat,stack:stacks[seat],hand:[deck.pop(),deck.pop(),deck.pop()]}));
    // Captures establish button movement, not the initial selection. Keep the
    // uncertified initial choice unpredictable and injectable in tests.
    const button=initialButton===undefined?dealt[randomInt(dealt.length)].seat:initialButton;
    const posting=field.length===1?null:flipPosting(dealt.map(p=>({...p,stack:p.stack+flipBonus(p.hand,p.stack)})),{button,level:1});
    db.exec('SAVEPOINT flip_create_session');
    try {
      db.prepare('INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards,hand_metadata,discard_opens_at) VALUES(?,?,?,?,?,?,?,?)').run(id, field.length===1?'finalized':'discard', deadline, now, now, JSON.stringify(boards),posting===null?null:JSON.stringify(posting),field.length===1?null:now);
      dealt.forEach(({userId,seat,hand}) => db.prepare('INSERT INTO flip_players(session_id,user_id,seat,hand,stack,purchased_stack,state) VALUES(?,?,?,?,?,?,?)').run(id, userId, seat, JSON.stringify(hand), stacks[seat], stacks[seat], field.length===1?'qualified':'active'));
      db.exec('RELEASE flip_create_session'); return id;
    } catch (e) { db.exec('ROLLBACK TO flip_create_session; RELEASE flip_create_session'); throw e; }
  }
  function discard(sessionId,userId,index){
    const s=read(sessionId),p=players(sessionId).find(p=>p.user_id===userId && p.state==='active');
    if(!p||s?.state!=='discard'||(s.discard_opens_at!==null&&clock()<Date.parse(s.discard_opens_at))||clock()>=Date.parse(s.deadline))throw Error('Discard closed');
    if(p.discarded!==null)throw Error('Already discarded');
    discardOne(JSON.parse(p.hand),index);
    db.prepare('UPDATE flip_players SET discarded=? WHERE session_id=? AND user_id=?').run(String(index),sessionId,userId);
    return view(sessionId,userId);
  }
  function advance(id){
    const s=read(id);if(!s)throw Error('Flip session not found');
    const active=players(id).filter(p=>p.state==='active');
    if(s.state==='discard'&&s.discard_opens_at!==null&&clock()<Date.parse(s.discard_opens_at))return view(id,null);
    if(s.state!=='discard'||(clock()<Date.parse(s.deadline)&&active.some(p=>p.discarded===null)))return view(id,null);
    const discarded=[];
    const seats=active.map(p=>{
      const hand=JSON.parse(p.hand),index=p.discarded===null?timedFlipDiscard(p,hand):Number(p.discarded);
      discarded.push({id:p.user_id,card:hand[index]});
      const bonus = flipBonus(hand, p.purchased_stack);
      return {id:p.user_id,stack:p.stack+bonus,stackBeforeBonus:p.stack,purchasedStack:p.purchased_stack,bonus,hole:discardOne(hand,index)};
    });
    const result=resolveFlipBoards(seats,JSON.parse(s.boards),discarded);
    // Dec 1 Stage H wall-clock captures span 37.881 s from the first
    // all-in frame to the next deal. Sampling does not establish exact
    // animation thresholds; the single-board duration remains unverified.
    const holdMs=showdownMs??(result.boards.length===2?38_000:18_000);
    const posting=s.hand_metadata===null?null:JSON.parse(s.hand_metadata);
    if(posting!==null)result.posting=posting;
    const round=db.prepare('SELECT COUNT(*) n FROM flip_rounds WHERE session_id=?').get(id).n+1;
    const final=result.winners.length===1, deck=shuffle(makeDeck()),settledAt=clock();
    const activeById=new Map(active.map(p=>[p.user_id,p]));
    const nextHands=new Map(result.winners.map(p=>[p.id,deck.splice(0,3)]));
    let nextPosting=posting;
    if(!final&&posting!==null){
      const survivors=result.winners.map(p=>{
        const old=activeById.get(p.id),hand=nextHands.get(p.id);
        return {userId:p.id,seat:old.seat,stack:p.stack+flipBonus(hand,old.purchased_stack)};
      });
      const opensAt=s.discard_opens_at===null?settledAt:settledAt+holdMs;
      nextPosting=flipPosting(survivors,{button:nextFlipButton(survivors.map(p=>p.seat),posting.button),level:flipPostingLevel(s.created_at,opensAt)});
    }
    const nextOpensAt=s.discard_opens_at===null?null:new Date(settledAt+holdMs).toISOString();
    const nextDeadline=new Date((nextOpensAt===null?settledAt:Date.parse(nextOpensAt))+discardMs).toISOString();
    db.exec('BEGIN IMMEDIATE');
    try{
      db.prepare('INSERT INTO flip_rounds VALUES(?,?,?,?,?)').run(id,round,s.boards,JSON.stringify(discarded),JSON.stringify(result));
      db.prepare("UPDATE flip_players SET state='eliminated',stack=0 WHERE session_id=? AND state='active'").run(id);
      for(const p of result.winners)db.prepare('UPDATE flip_players SET state=?,stack=?,hand=?,discarded=NULL WHERE session_id=? AND user_id=?').run(final?'qualified':'active',p.stack,JSON.stringify(nextHands.get(p.id)),id,p.id);
      db.prepare('UPDATE flip_sessions SET state=?,boards=?,deadline=?,updated_at=?,hand_metadata=?,discard_opens_at=? WHERE id=?').run(final?'finalized':'discard',JSON.stringify(dealFlipBoards(deck,result.winners.length)),nextDeadline,new Date(settledAt).toISOString(),nextPosting===null?null:JSON.stringify(nextPosting),nextOpensAt,id);
      db.exec('COMMIT');
    }catch(e){db.exec('ROLLBACK');throw e;}
    return view(id,null);
  }
  function finalize(id){
    const s=read(id);
    if(s?.state!=='finalized'||(s.discard_opens_at!==null&&clock()<Date.parse(s.discard_opens_at)))throw Error('Flip session has not produced a qualifier');
    return players(id).filter(p=>p.state==='qualified').map(p=>({userId:p.user_id,stack:p.stack}));
  }
  return {create,discard,advance,view,finalize};
}
