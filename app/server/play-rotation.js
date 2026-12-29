// Times use epoch half-hours: one event on :00 and one on :30 across DST.
// Only Play Money events are permitted. Registration is public before launch;
// every format in FULL_CYCLE_FORMAT_KEYS keeps late registration open (standard
// GG/Target events via late_reg > 0 with spare seats; Flip & Go via open Flights 2-8).
const HALF=30*60_000;
export const rotationFormats=[
 {key:'flip',name:'Flip & Go',game:'holdem',format:'NLH',ruleset:'play_flip_go',mode:'STANDARD',field:12,bots:12,capacity:18,stack:1000,late:0,buyin:100,fee:0,bounty:0,blind_speed:1},
 {key:'battle',name:'Mystery Battle Royale',game:'holdem',format:'NLH',ruleset:'play_mystery_battle',mode:'MYSTERY',field:18,bots:18,capacity:18,stack:1000,late:0,buyin:92,fee:8,bounty:0,blind_speed:1},
 {key:'target',name:'Target Stack Satellite',game:'holdem',format:'NLH',ruleset:'play_target_satellite',mode:'SATELLITE',field:6,bots:6,capacity:60,stack:1000,late:10,buyin:100,fee:0,bounty:0,blind_speed:1,ticket:'target_stack:1800'}
];
const pkoFormat={key:'pko',name:'Progressive Knockout',game:'holdem',format:'NLH',ruleset:'play_holdem_pko',mode:'BOUNTY',field:3,bots:9,capacity:9,stack:1000,late:0,buyin:100,fee:0,bounty:50,blind_speed:1};

const ggBase={ruleset:'',payout_curve:'gg',structure_type:'turbo',hand_for_hand:1,late_reg_itm_close:1,seats_per_table:6,final_table_seats:6,field:12,bots:12,capacity:60,stack:10000,blind_speed:3,fee:0,bounty:0,late:15};

export const extendedRotationFormats=[
 {key:'nlh_reentry',name:'Daily Re-Entry · NLH',game:'holdem',format:'NLH',mode:'STANDARD',...ggBase,buyin:100,reentry_max:2,early_bird_pct:10,bubble_protection:1,brand_series:'daily_guarantees'},
 {key:'pko_nlh',name:'Bounty Hunters PKO · NLH',game:'holdem',format:'NLH',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'pko',reentry_max:1,brand_series:'bounty_hunters'},
 {key:'sat_masters',name:'Masters Satellite · Multi-Seat',game:'holdem',format:'NLH',mode:'SATELLITE',...ggBase,buyin:100,target_buyin:500,satellite_auto_end:1,ticket:'OpenPlayers Masters · Freezeout · Play Money',targetOffset:2,targetKey:'masters_freezeout',brand_series:'step_satellite'},
 {key:'plo_pko',name:'Omaholic PLO Bounty · PKO',game:'omaha',format:'PLO',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'pko',reentry_max:1,brand_series:'omaholic'},
 {key:'masters_freezeout',name:'OpenPlayers Masters · Freezeout',game:'holdem',format:'NLH',mode:'STANDARD',...ggBase,buyin:500,featured_final_table:1,fft_hands_per_level:10,early_bird_pct:10,bubble_protection:1,brand_series:'ggmasters'},
 {key:'rebuy_addon',name:'Phoenix Rebuy & Add-On · NLH',game:'holdem',format:'NLH',mode:'STANDARD',...ggBase,buyin:100,rebuy_max:3,rebuy_until_level:5,rebuy_cost:100,rebuy_chips:10000,addon_cost:100,addon_fee:0,addon_chips:20000,brand_series:'phoenix_rebuy'},
 {key:'ocean_ko',name:'Ocean KO Multiplier · NLH',game:'holdem',format:'NLH',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'ocean_ko',reentry_max:1,brand_series:'ocean_ko'},
 {key:'sat_deepstack',name:'Deepstack Satellite · Target Stack',game:'holdem',format:'NLH',ruleset:'play_target_satellite',mode:'SATELLITE',field:6,bots:6,capacity:60,stack:1000,blind_speed:2,late:15,buyin:100,fee:0,bounty:0,ticket:'target_stack:1800',targetOffset:2,targetKey:'deepstack_nlh'},
 {key:'mystery_main',name:'Mystery Bounty Main · ITM Envelopes',game:'holdem',format:'NLH',mode:'MYSTERY',...ggBase,buyin:200,bounty:100,reentry_max:1,brand_series:'mystery_bounty'},
 {key:'deepstack_nlh',name:'Deepstack Championship · NLH',game:'holdem',format:'NLH',mode:'STANDARD',...ggBase,buyin:200,stack:20000,reentry_max:1,early_bird_pct:10,bubble_protection:1,brand_series:'daily_guarantees'},
 {key:'shortdeck_pko',name:'Short Deck Bounty · 6+ Hold\'em',game:'shortdeck',format:'Short Deck',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'pko',reentry_max:1,brand_series:'bounty_hunters'},
 {key:'nstack',name:'3-Stack Hold\'em · N-Stack',game:'holdem',format:'NLH',mode:'STANDARD',...ggBase,buyin:150,n_stacks:3,brand_series:'n_stack'},
 {key:'survival_bounty',name:'Survival Bounty · 25 Min Cutoff',game:'holdem',format:'NLH',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'pko',time_limit_min:25,survival_top_n:6,late:12,brand_series:'bounty_hunters'},
 {key:'plo5_freezeout',name:'5-Card Omaha · PLO-5',game:'omaha5',format:'PLO-5',mode:'STANDARD',...ggBase,buyin:100,brand_series:'omaholic'},
 {key:'knockout_nlh',name:'Fixed Knockout · NLH',game:'holdem',format:'NLH',mode:'BOUNTY',...ggBase,buyin:100,bounty:50,bounty_variant:'',reentry_max:1,brand_series:'bounty_hunters'},
];

// 16 distinct formats dividing 48 daily UTC half-hour slots evenly (3 full 8h cycles/day, no adjacent repeats).
export const FULL_CYCLE_FORMAT_KEYS=Object.freeze([
 'nlh_reentry','pko_nlh','sat_masters','plo_pko',
 'masters_freezeout','rebuy_addon','flip','ocean_ko',
 'sat_deepstack','mystery_main','deepstack_nlh','shortdeck_pko',
 'nstack','survival_bounty','plo5_freezeout','knockout_nlh',
]);

// David's rule (2026-12-06): the bots play every half-hour event. At the deal they take every
// seat humans have not, except seats a player can still buy after the deal: Flip & Go's later
// flights keep it at 12 bots. The Target Stack Satellite keeps its six: its prizes are tickets,
// and a field of bots would take them from the players it is meant for.
export function botField(f){return f.bots??f.field;}
const formatByKey=new Map([...rotationFormats,pkoFormat,...extendedRotationFormats].map(format=>[format.key,format]));

// Optional extended columns present on real server DBs but omitted from minimal unit-test fixtures.
const EXTENDED_COLUMNS=[
 ['bounty',0],['bounty_variant',''],['payout_curve',''],['structure_type',''],
 ['reentry_max',0],['rebuy_max',0],['rebuy_until_level',0],['rebuy_cost',0],['rebuy_chips',0],
 ['addon_cost',0],['addon_fee',0],['addon_chips',0],['n_stacks',1],
 ['hand_for_hand',0],['featured_final_table',0],['fft_hands_per_level',10],
 ['late_reg_itm_close',0],['bubble_protection',0],['early_bird_pct',0],
 ['target_buyin',0],['satellite_auto_end',0],['time_limit_min',0],['survival_top_n',0],
 ['seats_per_table',0],['final_table_seats',0],['brand_series',''],['target_tournament_id',null],
];

// These six native flights occupy different five-minute offsets when half-hour events overlap.
export function scheduledFlipFlight(rows){
 const seats=f=>rows.find(r=>r.flight===f)?.n||0;
 if(seats(1)<2)return 1; // Start the advertised flight before filling later guest tables.
 const order=[1,2,3,5,7,8,4,6];
 return order.find(f=>seats(f)===1) ?? order.find(f=>seats(f)===0)
   ?? [...order].sort((a,b)=>seats(a)-seats(b))[0];
}
export function releasedRotationFormats(releasedFormats=rotationFormats.map(format=>format.key)){
 const raw=typeof releasedFormats==='string'?releasedFormats.split(',').map(key=>key.trim()).filter(Boolean):releasedFormats;
 if(!Array.isArray(raw)||!raw.length)throw Error('At least one released rotation format is required');
 // Preserve 'all' for deployments that promise late entry at every start.
 const expanded=raw.flatMap(key=>key==='audit' ? [...FULL_CYCLE_FORMAT_KEYS, 'battle', 'target', 'pko']
   : key==='all'?FULL_CYCLE_FORMAT_KEYS:[key]);
 const uniqueKeys=[...new Set(expanded)];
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
 // Classic Target Stack seats cost 200 chips. Reuse the scheduled Deepstack
 // destination only where the release actually includes it.
 const deepstack=formats.findIndex(f=>f.key==='deepstack_nlh');
 const distance=(deepstack-formats.findIndex(f=>f.key==='target')+formats.length)%formats.length;
 return Array.from({length:48},(_,i)=>{
   const slot=first+i,f=formats[slot%formats.length];
   const link=f.key==='target' && deepstack>=0 && distance>=2 ? {targetKey:'deepstack_nlh',targetOffset:distance} : {};
   return {...f,...link,id:'play-rotation-'+slot,start_at:new Date(slot*HALF).toISOString()};
 });
}
function formatColumns(f,name){
 const ticket=f.ticket??(f.key==='target'?'target_stack:1800':'');
 const buyin=f.buyin??(f.key==='battle'?92:100);
 const fee=f.fee??(f.key==='battle'?8:0);
 return {
   name:name??`${f.name} · Play Money`,
   game:f.game||'holdem',
   format:f.format||'NLH',
   mode:f.mode,
   ruleset:f.ruleset??'',
   ticket,
   start_at:f.start_at,
   late_reg:f.late,
   max_players:f.capacity,
   starting_stack:f.stack,
   blind_speed:f.blind_speed??1,
   buyin,
   fee,
   gtd:f.gtd??0,
   ...Object.fromEntries(EXTENDED_COLUMNS.map(([col,def])=>[col,f[col]!==undefined?f[col]:def])),
 };
}
export function createPlayRotation(db,{createBot,registerBot,releasedFormats=rotationFormats.map(format=>format.key)}={}){
 const released=releasedRotationFormats(releasedFormats);
 db.exec('CREATE TABLE IF NOT EXISTS play_rotation_slots(id TEXT PRIMARY KEY,start_at TEXT NOT NULL,format TEXT NOT NULL);CREATE TABLE IF NOT EXISTS play_rotation_bots(position INTEGER PRIMARY KEY,user_id INTEGER NOT NULL UNIQUE REFERENCES users(id))');
 const botLookup=db.prepare('SELECT user_id FROM play_rotation_bots WHERE position=?');
 const saveBot=db.prepare('INSERT INTO play_rotation_bots VALUES(?,?)');
 const tableCols=new Set(db.prepare('PRAGMA table_info(tournaments)').all().map(c=>c.name));
 const activeExtCols=EXTENDED_COLUMNS.map(([col])=>col).filter(col=>tableCols.has(col));
 const hasTargetCol=tableCols.has('target_tournament_id');
 // Respect the same booking history as the managed satellite editor, even
 // after withdrawal removes the live registration. Small fixtures omit these tables.
 const hasTable=name=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
 const booked=hasTable('transactions') && db.prepare("SELECT 1 FROM transactions WHERE tournament_id=? AND kind='tourney_buyin' LIMIT 1");
 const awarded=hasTable('tourney_award_entries') && db.prepare('SELECT 1 FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL LIMIT 1');
 const managed=hasTable('audit_log') && db.prepare(`SELECT 1 FROM audit_log WHERE action='bind_satellite_target'
   AND json_extract(CASE WHEN json_valid(detail) THEN detail END,'$.source_tournament_id')=? LIMIT 1`);
 const locked=id=>booked?.get(id)||awarded?.get(id)||managed?.get(id);
 const insertCols=['id','name','game','format','mode','ruleset','ticket','start_at','late_reg','max_players','starting_stack','blind_speed','buyin','fee','gtd','play_money','enabled',...activeExtCols];
 const put=db.prepare(`INSERT INTO tournaments(${insertCols.join(',')}) VALUES(${insertCols.map(()=>'?').join(',')})`);
 const updateCols=['name','game','format','mode','ruleset','ticket','start_at','late_reg','max_players','starting_stack','blind_speed','buyin','fee','gtd',...activeExtCols];
 const upd=db.prepare(`UPDATE tournaments SET ${updateCols.map(c=>`${c}=?`).join(',')} WHERE id=?`);

 function insert(f,name){
   const vals=formatColumns(f,name);
   db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run(f.id,f.start_at,f.key);
   const fixed={id:f.id,play_money:1,enabled:1,...vals};
   put.run(...insertCols.map(c=>fixed[c]));
 }
 function rewrite(id,f){
   const vals=formatColumns(f);
   db.prepare('UPDATE play_rotation_slots SET start_at=?,format=? WHERE id=?').run(f.start_at,f.key,id);
   upd.run(...updateCols.map(c=>vals[c]),id);
 }
 function bindScheduledSatellites(desired,now){
   if(!hasTargetCol)return;
   const desiredById=new Map(desired.map(f=>[f.id,f]));
   for(const f of desired){
     if(!(f.targetOffset>0))continue;
     const match=/^play-rotation-(\d+)$/.exec(f.id);
     if(!match)continue;
     const source=db.prepare(`SELECT t.id,t.start_at,t.status,t.enabled,t.ruleset,t.mode,t.ticket,t.target_tournament_id,t.target_buyin,
       (SELECT COUNT(*) FROM tourney_regs r WHERE r.tournament_id=t.id) AS entrants
       FROM tournaments t WHERE t.id=?`).get(f.id);
     if(!source||source.status!=='registering'||source.enabled!==1||Date.parse(source.start_at)<=now||source.entrants>0)continue;
     if(f.key==='target' && (source.target_tournament_id || locked(source.id)))continue;
     const targetId='play-rotation-'+(Number(match[1])+f.targetOffset);
     const plannedTarget=desiredById.get(targetId);
     if(f.targetKey&&plannedTarget&&plannedTarget.key!==f.targetKey)continue;
     const target=db.prepare(`SELECT id,name,start_at,status,enabled,ruleset,mode,play_money,buyin,fee
       FROM tournaments WHERE id=?`).get(targetId);
     if(!target||target.status!=='registering'||target.enabled!==1||target.play_money!==1||target.ruleset||target.mode==='SATELLITE')continue;
     if(Date.parse(target.start_at)<=Date.parse(source.start_at))continue;
     const nextTargetBuyin=source.ruleset===''?(Number(target.buyin||0)+Number(target.fee||0)):(source.target_buyin||0);
     const nextTicket=source.ruleset===''?target.name:source.ticket;
     if(source.target_tournament_id!==target.id||source.target_buyin!==nextTargetBuyin||source.ticket!==nextTicket){
       db.prepare('UPDATE tournaments SET target_tournament_id=?,target_buyin=?,ticket=? WHERE id=?')
         .run(target.id,nextTargetBuyin,nextTicket,source.id);
     }
   }
 }
 function publish(now){
   const desired=rotationRows(now,{releasedFormats:released.map(format=>format.key)});
   // Publish trailing satellite targets alongside their sources so a slot near the end
   // of the 48-slot horizon never opens for bookings with an unbound target_tournament_id.
   const toPublish=[...desired];
   const seenIds=new Set(desired.map(f=>f.id));
   for(const f of desired){
     if(!(f.targetOffset>0))continue;
     const match=/^play-rotation-(\d+)$/.exec(f.id);
     if(!match)continue;
     const targetSlot=Number(match[1])+f.targetOffset;
     const targetId='play-rotation-'+targetSlot;
     if(seenIds.has(targetId))continue;
     const tf=released[targetSlot%released.length];
     if(f.targetKey&&tf.key!==f.targetKey)continue;
     seenIds.add(targetId);
     toPublish.push({...tf,id:targetId,start_at:new Date(targetSlot*HALF).toISOString()});
   }
   db.exec('BEGIN IMMEDIATE');
   const conflicts=[];
   try{
     // A qualified seat is a booking even before the target receives a direct entry.
     const protectedTargets = hasTargetCol ? new Set(db.prepare(`SELECT t.target_tournament_id AS id
       FROM tournaments t WHERE t.target_tournament_id IS NOT NULL AND t.target_tournament_id<>''
       AND (t.status IN ('running','completed') OR EXISTS (
         SELECT 1 FROM tourney_regs r WHERE r.tournament_id=t.id))`).all().map(row => row.id)) : new Set();
     for(const f of toPublish){
       const old=db.prepare('SELECT s.format,s.start_at,t.status,t.enabled,(SELECT COUNT(*) FROM tourney_regs r WHERE r.tournament_id=t.id) AS entrants FROM play_rotation_slots s JOIN tournaments t ON t.id=s.id WHERE s.id=?').get(f.id);
       const eligible=old&&old.status==='registering'&&old.enabled===1&&Date.parse(old.start_at)>now;
       if(old&&old.format!==f.key&&eligible&&(old.entrants>0||protectedTargets.has(f.id)||(old.format==='target'&&locked(f.id))))conflicts.push(f.id);
     }
     if(conflicts.length)throw Error(`Cannot cut over rotation; booked future slots: ${conflicts.join(', ')}`);
     for(const f of toPublish){
       const old=db.prepare('SELECT s.format,s.start_at,t.status,t.enabled FROM play_rotation_slots s JOIN tournaments t ON t.id=s.id WHERE s.id=?').get(f.id);
       if(!old){insert(f);continue;}
       if(old.format!==f.key&&old.status==='registering'&&old.enabled===1&&Date.parse(old.start_at)>now)rewrite(f.id,f);
     }
     bindScheduledSatellites(toPublish,now);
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
     // coverage, and never fall back to spawning another waiting Flip when Battle
     // is not released — fall back to any non-Flip, non-Satellite format instead.
     const waitingFlip=running.some(t=>t.ruleset==='play_flip_go');
     let base;
     if(waitingFlip){
       base=released.find(format=>format.key==='battle')
         ||released.find(format=>format.key!=='flip'&&format.mode!=='SATELLITE')
         ||released.find(format=>format.key!=='flip');
       if(!base){
         const waiting=running.find(t=>t.ruleset==='play_flip_go');
         db.exec('COMMIT');
         return {created:false,id:waiting.id,reason:'waiting'};
       }
     }else{
       base=released.find(format=>format.key==='flip')
         ||released.find(format=>format.mode!=='SATELLITE')
         ||released[0];
     }
     const pending=db.prepare("SELECT t.id FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE t.id LIKE 'play-rotation-cover-%' AND t.status='registering' AND t.enabled=1 AND s.start_at<=? ORDER BY s.start_at LIMIT 1").get(new Date(now).toISOString());
     if(pending){db.exec('COMMIT');return {created:false,id:pending.id,reason:'pending'};}
     let id=`play-rotation-cover-${now}`,suffix=0;
     while(db.prepare('SELECT 1 FROM tournaments WHERE id=?').get(id)||db.prepare('SELECT 1 FROM play_rotation_slots WHERE id=?').get(id))id=`play-rotation-cover-${now}-${++suffix}`;
     const f={...base,id,start_at:new Date(now).toISOString()};
     insert(f,(base.key==='battle'?'Battle Royale':base.name)+' Anytime · Play Money');
     db.exec('COMMIT');return {created:true,id};
   }catch(e){db.exec('ROLLBACK');throw e;}
 }
 /** The bot account at `k` in the shared pool, created the first time it is needed. */
 function botAt(k){
   const known=botLookup.get(k)?.user_id;
   if(known)return known;
   const uid=createBot(k);
   saveBot.run(k,uid);
   return uid;
 }
 function fillDue(t,now){
   const slot=db.prepare('SELECT format,start_at FROM play_rotation_slots WHERE id=?').get(t.id);
   if(!slot||Date.parse(slot.start_at)>now||t.status!=='registering')return;
   const f=formatByKey.get(slot.format);
   const count=()=>db.prepare('SELECT count(*) n FROM tourney_regs WHERE tournament_id=?').get(t.id).n;
   const target=botField(f);
   for(let k=0;k<target && count()<target;k++){
     const uid=botAt(k);
     if(!db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(t.id,uid))registerBot(uid,t);
   }
 }
 return {publish,ensureCoverage,fillDue,botAt,isBot:uid=>!!db.prepare('SELECT 1 FROM play_rotation_bots WHERE user_id=?').get(uid)};
}
