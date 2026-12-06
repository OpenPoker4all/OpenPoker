// Times use epoch half-hours: one event on :00 and one on :30 across DST.
// Only Play Money events are permitted. Registration is public before launch;
// fixed-field modes close at the deal. Target satellites also accept late seats.
const HALF=30*60_000;
export const rotationFormats=[
 {key:'flip',name:'Flip & Go',ruleset:'play_flip_go',mode:'STANDARD',field:12,bots:12,capacity:18,stack:1000,late:0},
 {key:'battle',name:'Mystery Battle Royale',ruleset:'play_mystery_battle',mode:'MYSTERY',field:18,bots:18,capacity:18,stack:1000,late:0},
 {key:'target',name:'Target Stack Satellite',ruleset:'play_target_satellite',mode:'SATELLITE',field:6,bots:6,capacity:60,stack:1000,late:10}
];
const pkoFormat={key:'pko',name:'Progressive Knockout',ruleset:'play_holdem_pko',mode:'BOUNTY',field:3,bots:9,capacity:9,stack:1000,late:0};
// David's rule (2026-12-06): the bots play every half-hour event. At the deal they take every
// seat humans have not, except seats a player can still buy after the deal: Flip & Go's later
// flights keep it at 12 bots. The Target Stack Satellite keeps its six: its prizes are tickets,
// and a field of bots would take them from the players it is meant for.
export function botField(f){return f.bots??f.field;}
const formatByKey=new Map([...rotationFormats,pkoFormat].map(format=>[format.key,format]));
// These six native flights occupy different five-minute offsets when half-hour events overlap.
export function scheduledFlipFlight(rows){
 const seats=f=>rows.find(r=>r.flight===f)?.n||0;
 if(seats(1)<2)return 1; // Start the advertised flight before filling later guest tables.
 const order=[1,2,3,5,7,8,4,6];
 return order.find(f=>seats(f)===1) ?? order.find(f=>seats(f)===0)
   ?? [...order].sort((a,b)=>seats(a)-seats(b))[0];
}
export function releasedRotationFormats(releasedFormats=rotationFormats.map(format=>format.key)){
 const keys=typeof releasedFormats==='string'?releasedFormats.split(',').map(key=>key.trim()).filter(Boolean):releasedFormats;
 if(!Array.isArray(keys)||!keys.length)throw Error('At least one released rotation format is required');
 const uniqueKeys=[...new Set(keys)];
 const formats=uniqueKeys.map(key=>formatByKey.get(key));
 if(formats.some(format=>!format))throw Error('Unknown released format in rotation configuration');
 return formats;
}
// A Flip session stays in discard through its runout and presentation;
// finalized sessions and future flights are not playable coverage.
export function rotationGameplayActive({ruleset,roomAlive=false,sessionStates=[]}){
 if(roomAlive)return true;
 if(ruleset!=='play_flip_go')return false;
 return sessionStates.some(state=>state==='discard');
}
export function rotationRows(now,{releasedFormats=rotationFormats.map(format=>format.key)}={}){
 const first=Math.ceil(now/HALF);
 const formats=releasedRotationFormats(releasedFormats);
 return Array.from({length:48},(_,i)=>{
   const slot=first+i,f=formats[slot%formats.length];
   return {...f,id:'play-rotation-'+slot,start_at:new Date(slot*HALF).toISOString()};
 });
}
export function createPlayRotation(db,{createBot,registerBot,releasedFormats=rotationFormats.map(format=>format.key)}={}){
 const released=releasedRotationFormats(releasedFormats);
 db.exec('CREATE TABLE IF NOT EXISTS play_rotation_slots(id TEXT PRIMARY KEY,start_at TEXT NOT NULL,format TEXT NOT NULL);CREATE TABLE IF NOT EXISTS play_rotation_bots(position INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id))');
 const botLookup=db.prepare('SELECT user_id FROM play_rotation_bots WHERE position=?');
 const saveBot=db.prepare('INSERT INTO play_rotation_bots VALUES(?,?)');
 const put=db.prepare("INSERT INTO tournaments(id,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled) VALUES(?,?,'holdem','NLH',?,?,?,?,?,?,?,1,?,?,0,1,1)");
 function insert(f,name=f.name+' · Play Money'){
   db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run(f.id,f.start_at,f.key);
   put.run(f.id,name,f.mode,f.ruleset,f.key==='target'?'target_stack:1800':'',f.start_at,f.late,f.capacity,f.stack,f.key==='battle'?92:f.key==='pko'?100:100,f.key==='battle'?8:0);
   if(f.key==='pko') db.prepare("UPDATE tournaments SET bounty=50 WHERE id=?").run(f.id);
 }
 function rewrite(id,f,previousFormat){
   db.prepare('UPDATE play_rotation_slots SET start_at=?,format=? WHERE id=?').run(f.start_at,f.key,id);
   db.prepare("UPDATE tournaments SET name=?,mode=?,ruleset=?,ticket=?,start_at=?,late_reg=?,max_players=?,starting_stack=?,buyin=?,fee=? WHERE id=?")
     .run(f.name+' · Play Money',f.mode,f.ruleset,f.key==='target'?'target_stack:1800':'',f.start_at,f.late,f.capacity,f.stack,f.key==='battle'?92:f.key==='pko'?100:100,f.key==='battle'?8:0,id);
   if(f.key==='pko') db.prepare("UPDATE tournaments SET bounty=50 WHERE id=?").run(id); else if(previousFormat==='pko') db.prepare("UPDATE tournaments SET bounty=0 WHERE id=?").run(id);
 }
 function publish(now){
   const desired=rotationRows(now,{releasedFormats:released.map(format=>format.key)});
   db.exec('BEGIN IMMEDIATE');
   const conflicts=[];
   try{
     for(const f of desired){
       const old=db.prepare('SELECT s.format,s.start_at,t.status,t.enabled,(SELECT COUNT(*) FROM tourney_regs r WHERE r.tournament_id=t.id) AS entrants FROM play_rotation_slots s JOIN tournaments t ON t.id=s.id WHERE s.id=?').get(f.id);
       const eligible=old&&old.status==='registering'&&old.enabled===1&&Date.parse(old.start_at)>now;
       if(old&&old.format!==f.key&&eligible&&old.entrants>0)conflicts.push(f.id);
     }
     if(conflicts.length)throw Error(`Cannot cut over rotation; booked future slots: ${conflicts.join(', ')}`);
     for(const f of desired){
       const old=db.prepare('SELECT s.format,s.start_at,t.status,t.enabled FROM play_rotation_slots s JOIN tournaments t ON t.id=s.id WHERE s.id=?').get(f.id);
       if(!old){insert(f);continue;}
       if(old.format!==f.key&&old.status==='registering'&&old.enabled===1&&Date.parse(old.start_at)>now)rewrite(f.id,f,old.format);
     }
     db.exec('COMMIT');
   }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function ensureCoverage(now,isActive){
   db.exec('BEGIN IMMEDIATE');try{
     const running=db.prepare("SELECT t.* FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE t.status='running' AND t.enabled=1 ORDER BY t.start_at").all();
     const active=running.find(t=>isActive(t));
     if(active){db.exec('COMMIT');return {created:false,id:active.id,reason:'running'};}
    // A persisted Flip can remain in its multi-flight bookkeeping stage after
    // its last room/session has ended. Do not let that waiting row suppress
    // coverage; use the existing Battle format for the replacement so the
    // scheduler does not accumulate another waiting Flip.
     const waitingFlip=running.some(t=>t.ruleset==='play_flip_go');
     if(waitingFlip&&released.length===1&&released[0].key==='flip'){
       const waiting=running.find(t=>t.ruleset==='play_flip_go');
       db.exec('COMMIT');
       return {created:false,id:waiting.id,reason:'waiting'};
     }
     const pending=db.prepare("SELECT t.id FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE t.id LIKE 'play-rotation-cover-%' AND t.status='registering' AND t.enabled=1 AND s.start_at<=? ORDER BY s.start_at LIMIT 1").get(new Date(now).toISOString());
     if(pending){db.exec('COMMIT');return {created:false,id:pending.id,reason:'pending'};}
     let id=`play-rotation-cover-${now}`,suffix=0;
     while(db.prepare('SELECT 1 FROM tournaments WHERE id=?').get(id)||db.prepare('SELECT 1 FROM play_rotation_slots WHERE id=?').get(id))id=`play-rotation-cover-${now}-${++suffix}`;
     const preferred=waitingFlip?'battle':'flip',base=released.find(format=>format.key===preferred)||released[0],f={...base,id,start_at:new Date(now).toISOString()};
     insert(f,(base.key==='battle'?'Battle Royale':base.name)+' Anytime · Play Money');
     db.exec('COMMIT');return {created:true,id};
   }catch(e){db.exec('ROLLBACK');throw e;}
 }
 function fillDue(t,now){
   const slot=db.prepare('SELECT format,start_at FROM play_rotation_slots WHERE id=?').get(t.id);
   if(!slot||Date.parse(slot.start_at)>now||t.status!=='registering')return;
   const f=formatByKey.get(slot.format);
   const count=()=>db.prepare('SELECT count(*) n FROM tourney_regs WHERE tournament_id=?').get(t.id).n;
   const target=botField(f);
   for(let k=0;k<target && count()<target;k++){
     let uid=botLookup.get(k)?.user_id;
     if(!uid){uid=createBot(k);saveBot.run(k,uid);}
     if(!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id,uid))registerBot(uid,t);
   }
 }
 return {publish,ensureCoverage,fillDue,isBot:uid=>!!db.prepare('SELECT 1 FROM play_rotation_bots WHERE user_id=?').get(uid)};
}
