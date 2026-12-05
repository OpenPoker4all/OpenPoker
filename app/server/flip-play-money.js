import {movePlayBalance} from './play-wallet.js';
import { randomUUID } from 'node:crypto';
import {flipFlightClosesAt} from './flip-flight-clock.js';

const MAX_FLIGHTS = 8;
const MAX_STACKS = 5;


const fail = (message, status = 400) => { throw Object.assign(new Error(message), { status }); };

function isFlipPlay(t) { return t && !t.chip_economy && t.ruleset === 'play_flip_go'; }
function price(t) { const n = Number(t.buyin) + Number(t.fee); return Number.isSafeInteger(n) && n > 0 ? n : fail('Invalid Flip entry price', 409); }
// Keep stack purchases, people and repeated flights separate without changing ledger terms.
export function flipEntrySummary(db,t) {
  const row=db.prepare("SELECT COUNT(*) stacks,COUNT(DISTINCT user_id) players,COUNT(DISTINCT flight||':'||user_id) flightRegistrations FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed')").get(t.id);
  if(!row.stacks && t.entrants>0)return null; // Historical entries predate stack receipts.
  const stage=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(t.id)?.stage;
  const qualifiedPlayers=stage==='go_skipped' ? row.players : db.prepare("SELECT COUNT(DISTINCT p.user_id) n FROM (SELECT session FROM flip_event_tables WHERE event=? UNION SELECT session FROM flip_event_flights WHERE event=?) f JOIN flip_players p ON p.session_id=f.session WHERE p.state='qualified'").get(t.id,t.id).n;
  const goQualifiers=['go','go_skipped'].includes(stage) ? qualifiedPlayers||null : null;
  return {...row,qualifiedPlayers,goQualifiers,...(stage==='go_skipped'?{directGo:true}:{})};
}

export function flipFlights(db, tournamentId, userId) {

  const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId);
  const purchases=db.prepare("SELECT flight,user_id,COUNT(*) stacks FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed') GROUP BY flight,user_id").all(tournamentId);
  // Read only public stack state. Never include dealt cards or discard decisions.
  const played=db.prepare(`SELECT f.flight,p.user_id,p.stack,p.state FROM
    (SELECT flight,session FROM flip_event_flights WHERE event=? UNION SELECT flight,session FROM flip_event_tables WHERE event=?) f
    JOIN flip_players p ON p.session_id=f.session`).all(tournamentId,tournamentId);
  const skipped=db.prepare('SELECT stage FROM flip_event_state WHERE event=?').get(tournamentId)?.stage==='go_skipped';
  const identity=db.prepare('SELECT nick,country FROM users WHERE id=?');
  return Array.from({length:MAX_FLIGHTS},(_,i)=>{
    const flight=i+1,entries=purchases.filter(p=>p.flight===flight),field=played.filter(p=>p.flight===flight),closesAt=flipFlightClosesAt(t,flight);
    // The nine-player last-flight exception advances paid stacks without sessions.
    // Its durable stage distinguishes actual advancement from a merely closed flight.
    if(skipped && flight===MAX_FLIGHTS && !field.length)
      field.push(...entries.map(p=>({user_id:p.user_id,stack:p.stacks*1000,state:'qualified'})));
    const survivors=field.filter(p=>p.state!=='eliminated' && p.stack>0);
    const qualifiers=field.filter(p=>p.state==='qualified');
    const qualifiedPlayers=[...qualifiers].sort((a,b)=>b.stack-a.stack||a.user_id-b.user_id).map((p,i)=>{
      const user=identity.get(p.user_id),country=String(user?.country||'').trim().toUpperCase();
      return {rank:i+1,id:p.user_id,nick:user?.nick||'Player',country:/^[A-Z]{2}$/.test(country)?country:'',chips:p.stack};
    });
    const stacks=field.length ? survivors.map(p=>p.stack) : entries.map(p=>p.stacks*1000);
    const total=stacks.reduce((sum,n)=>sum+n,0);
    const phase=field.length ? field.some(p=>p.state==='active')?'running':'completed' : Date.now()<closesAt && ['registering','running'].includes(t.status)?'registering':'closed';
    return {flight,closesAt,phase,open:phase==='registering' && entries.length<t.max_players,stacks:entries.find(p=>p.user_id===userId)?.stacks||0,qualifiedPlayers,
      summary:{players:entries.length,stackPurchases:entries.reduce((sum,p)=>sum+p.stacks,0),playersLeft:stacks.length,qualifiers:qualifiers.length,qualifyingChips:qualifiers.reduce((sum,p)=>sum+p.stack,0),
        stacks:stacks.length?{largest:Math.max(...stacks),smallest:Math.min(...stacks),average:Math.round(total/stacks.length),total}:null}};
  });
}

export function registerFlipPlayStacks(db, tournamentId, userId, flight, stacks, sponsorBot=false) {
  const receipt=registerFlipPlayFlights(db,tournamentId,userId,[flight],stacks,sponsorBot);
  return {ok:receipt.ok,flight,stacks,balance:receipt.balance};
}

export function registerFlipPlayFlights(db, tournamentId, userId, flights, stacks, sponsorBot=false) {
  if (!Array.isArray(flights) || !flights.length || flights.length>MAX_FLIGHTS || new Set(flights).size!==flights.length) fail('Select distinct Flip flights');
  if (sponsorBot && flights.length!==1) fail('Sponsored entries use one flight',409);

  if (flights.some(flight=>!Number.isInteger(flight)||flight<1||flight>MAX_FLIGHTS)) fail('Flight must be between 1 and 8');
  if (!Number.isInteger(stacks) || stacks < 1 || stacks > MAX_STACKS) fail('Stacks must be between 1 and 5');
  db.exec('BEGIN IMMEDIATE');
  try {
    const t = db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId);
    if (!isFlipPlay(t)) fail('Not a Play Money Flip event', 404);
    if (!t.enabled || !['registering','running'].includes(t.status)) fail('Registration is closed', 409);
    let balance;
    for (const flight of flights) {
    const existing = db.prepare("SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND flight=? AND status='paid'").get(tournamentId, userId, flight).n;
    if (existing) fail('Already registered for this flight', 409);
    if(sponsorBot && (t.status!=='registering'||!db.prepare('select 1 from play_rotation_bots where user_id=?').get(userId)))fail('Invalid sponsored entry',409);
    if (!sponsorBot && Date.now() >= flipFlightClosesAt(t, flight)) fail('This flight is closed', 409);
    const used = db.prepare("SELECT COUNT(DISTINCT user_id) n FROM flip_play_entries WHERE tournament_id=? AND flight=? AND status='paid'").get(tournamentId, flight).n;
    if (used >= t.max_players) fail('Flight is full', 409);
    const unit=price(t),total=stacks*unit;
    if(!Number.isSafeInteger(total))fail('Invalid total entry price',409);
    if(sponsorBot){
      const bal=db.prepare('SELECT balance FROM users WHERE id=?').get(userId).balance/100;
      if(bal<total){
        movePlayBalance(db,userId,Math.ceil(total-bal));
        db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id) VALUES(?,'bot_entry_grant','PLAY',?,?,?,?,?)").run(userId,Math.ceil(total-bal),bal+Math.ceil(total-bal),t.name,'flip-bot-grant:'+t.id+':'+flight,t.id);
      }
    }
    const balanceAfter = movePlayBalance(db,userId,-total);
    for (let i = 1; i <= stacks; i++) {
      const stackNo = i, id = randomUUID(), reference = `entry:${id}`;
      db.prepare('INSERT INTO flip_play_entries(id,tournament_id,user_id,flight,stack_no,amount,reference) VALUES(?,?,?,?,?,?,?)').run(id,tournamentId,userId,flight,stackNo,price(t),reference);
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id,session_id)
        VALUES(?, 'tourney_buyin', 'PLAY', ?, ?, ?, ?, ?, ?)`)
        .run(userId, -price(t), balanceAfter + (stacks - i) * unit, `Flip ${t.name} flight ${flight} stack ${stackNo}`, reference, tournamentId, id);
    }
    db.prepare('UPDATE tournaments SET entrants=entrants+? WHERE id=?').run(1,tournamentId);
    db.prepare('INSERT OR IGNORE INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(tournamentId,userId,`flip:${tournamentId}:${userId}`);
    const receipt=db.prepare("SELECT id FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND status='paid' ORDER BY rowid LIMIT 1").get(tournamentId,userId);
    db.prepare('INSERT INTO tourney_award_entries(tournament_id,user_id,entry_id) VALUES(?,?,?) ON CONFLICT(tournament_id,user_id) DO UPDATE SET entry_id=excluded.entry_id').run(tournamentId,userId,receipt.id);
    balance=balanceAfter;
    }
    db.exec('COMMIT');
    return {ok:true,flights,stacks,balance};
  } catch (e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

export function refundFlipPlayEntries(db, tournamentId, userId, flight = null) {
 db.exec('BEGIN IMMEDIATE');
  try {
    const where = flight == null ? 'tournament_id=? AND user_id=? AND status=\'paid\'' : 'tournament_id=? AND user_id=? AND flight=? AND status=\'paid\'';
    const args = flight == null ? [tournamentId,userId] : [tournamentId,userId,flight];
    const rows = db.prepare(`SELECT * FROM flip_play_entries WHERE ${where}`).all(...args);
    if (!rows.length) { db.exec('COMMIT'); return { refunded: 0, amount: 0 }; }
    const t=db.prepare('SELECT * FROM tournaments WHERE id=?').get(tournamentId);
    if(t.status!=='registering'||rows.some(r=>Date.now()>=flipFlightClosesAt(t,r.flight)))fail('Unregistration closed',409);
    const amount = rows.reduce((n,r) => n + r.amount, 0);
    const balanceAfter = movePlayBalance(db,userId,amount);
    let refundedBalance=balanceAfter-amount;
    for (const r of rows) {
      refundedBalance+=r.amount;
      db.prepare("UPDATE flip_play_entries SET status='refunded' WHERE id=?").run(r.id);
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id,session_id) VALUES(?,?, 'PLAY', ?, ?, ?, ?, ?, ?)`)
        .run(userId,'tourney_refund',r.amount,refundedBalance,`Flip refund flight ${r.flight} stack ${r.stack_no}`,`flip-refund:${r.id}`,tournamentId,r.id);
    }
    db.prepare('UPDATE tournaments SET entrants=MAX(0,entrants-?) WHERE id=?').run(new Set(rows.map(r=>r.flight)).size,tournamentId);
    if (!db.prepare("SELECT 1 FROM flip_play_entries WHERE tournament_id=? AND user_id=? AND status='paid'").get(tournamentId,userId))
      {db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(tournamentId,userId);
       db.prepare('UPDATE tourney_award_entries SET entry_id=NULL WHERE tournament_id=? AND user_id=?').run(tournamentId,userId);}
    db.exec('COMMIT'); return { refunded: rows.length, amount, balance: balanceAfter };
  } catch(e) { try { db.exec('ROLLBACK'); } catch {} throw e; }
}

// No stack receipts means a legacy event: its caller retains the original terms.
export function paidFlipPrizePool(db, t) {
  if (!isFlipPlay(t)) return null;
  const {n}=db.prepare("SELECT COUNT(*) n FROM flip_play_entries WHERE tournament_id=? AND status IN ('paid','consumed')").get(t.id);
  return poolFromPaidStacks(t,n);
}

function poolFromPaidStacks(t,n) {
  return n ? Math.max(Number(t.gtd)||0,n*t.buyin) : null;
}

export function withPaidFlipPools(db, rows) {
  const ids=rows.filter(isFlipPlay).map(t=>t.id);
  if (!ids.length) return rows;
  const counts=new Map(db.prepare(`SELECT tournament_id, COUNT(*) n FROM flip_play_entries
    WHERE tournament_id IN (SELECT value FROM json_each(?)) AND status IN ('paid','consumed')
    GROUP BY tournament_id`).all(JSON.stringify(ids)).map(r=>[r.tournament_id,r.n]));
  return rows.map(t=>isFlipPlay(t) && counts.has(t.id)
    ? {...t,prizePool:poolFromPaidStacks(t,counts.get(t.id))} : t);
}
