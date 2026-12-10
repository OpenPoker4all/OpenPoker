import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {rotationRows,createPlayRotation,rotationGameplayActive,botField,releasedRotationFormats,FULL_CYCLE_FORMAT_KEYS} from './play-rotation.js';

test('waiting multi Flip with no active room or session does not count as playable coverage',()=>{
 assert.equal(rotationGameplayActive({ruleset:'play_flip_go',roomAlive:false,sessionStates:[]}),false);
 assert.equal(rotationGameplayActive({ruleset:'play_flip_go',roomAlive:false,sessionStates:['finalized']}),false);
 assert.equal(rotationGameplayActive({ruleset:'play_flip_go',roomAlive:false,sessionStates:['discard']}),true);
 assert.equal(rotationGameplayActive({ruleset:'play_mystery_battle',roomAlive:true,sessionStates:[]}),true);
 assert.equal(rotationGameplayActive({ruleset:'play_mystery_battle',roomAlive:false,sessionStates:[]}),false);
});
test('explicit PKO rotation creates a three-player 100/50 Play Money slot',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering',bounty INTEGER DEFAULT 0)");
 const now=Date.UTC(2026,11,2,12), rotation=createPlayRotation(db,{releasedFormats:['pko'],createBot:()=>1,registerBot:()=>{}});
 rotation.publish(now);
 const row=db.prepare("SELECT t.*,s.format FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE s.format='pko'").get();
 assert.deepEqual({format:row.format,ruleset:row.ruleset,mode:row.mode,field:row.max_players,stack:row.starting_stack,buyin:row.buyin,bounty:row.bounty},{format:'pko',ruleset:'play_holdem_pko',mode:'BOUNTY',field:9,stack:1000,buyin:100,bounty:50});
 db.close();
});
test('released format configuration fills one format or alternates two formats across UTC days',()=>{
 const noon=Date.UTC(2026,10,30,12);
 const one=rotationRows(noon,{releasedFormats:['battle']});
 assert.equal(one.length,48);
 assert.deepEqual(new Set(one.map(row=>row.key)),new Set(['battle']));
 const two=rotationRows(noon,{releasedFormats:['flip','battle']});
 const nextDay=rotationRows(noon+24*60*60_000,{releasedFormats:['flip','battle']});
 assert.deepEqual(two.map(row=>row.key),nextDay.map(row=>row.key),'UTC slot parity is stable across days');
 assert.deepEqual(two.slice(0,4).map(row=>row.key),['flip','battle','flip','battle']);
 assert.throws(()=>rotationRows(noon,{releasedFormats:['not-released']}),/released format/i);
 assert.deepEqual(rotationRows(noon,{releasedFormats:['flip','flip','battle']}).slice(0,2).map(row=>row.key),['flip','battle']);
});
test('a sole released Flip does not create an unbounded waiting-cover chain',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering')");
 const rotation=createPlayRotation(db,{releasedFormats:['flip'],createBot:()=>1,registerBot:()=>{}});
 rotation.publish(Date.UTC(2026,11,2));
 const running=db.prepare("SELECT * FROM tournaments WHERE id LIKE 'play-rotation-%' ORDER BY start_at LIMIT 1").get();
 db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(running.id);
 const result=rotation.ensureCoverage(Date.UTC(2026,11,2),()=>false);
 assert.deepEqual(result,{created:false,id:running.id,reason:'waiting'});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,0);
 db.close();
});
test('format cutover rewrites only unbooked future slots and blocks booked conflicts atomically',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering')");
 const now=Date.UTC(2026,11,2,12), first=createPlayRotation(db,{releasedFormats:['flip','battle'],createBot:()=>1,registerBot:()=>{}});
 first.publish(now);
 const target=db.prepare("SELECT id,start_at,format FROM play_rotation_slots WHERE start_at>? ORDER BY start_at LIMIT 1").get(new Date(now).toISOString());
 const before=db.prepare('SELECT ruleset,name FROM tournaments WHERE id=?').get(target.id);
 const changed=createPlayRotation(db,{releasedFormats:['battle','flip'],createBot:()=>1,registerBot:()=>{}});
 changed.publish(now);
 const after=db.prepare('SELECT ruleset,name FROM tournaments WHERE id=?').get(target.id);
 assert.notEqual(after.ruleset,before.ruleset);
 db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(target.id,77);
 const snapshot=db.prepare('SELECT ruleset,name FROM tournaments WHERE id=?').get(target.id);
 assert.throws(()=>createPlayRotation(db,{releasedFormats:['flip','battle'],createBot:()=>1,registerBot:()=>{}}).publish(now),/booked future slots/);
 assert.deepEqual(db.prepare('SELECT ruleset,name FROM tournaments WHERE id=?').get(target.id),snapshot);
 db.close();
});
test('cutover grandfathers due and running legacy rows, including covers',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering')");
 const now=Date.UTC(2026,11,2,12), rotation=createPlayRotation(db,{releasedFormats:['flip','battle'],createBot:()=>1,registerBot:()=>{}});
 rotation.publish(now);
 const due=db.prepare("SELECT id FROM play_rotation_slots WHERE start_at>? ORDER BY start_at LIMIT 1").get(new Date(now).toISOString());
 db.prepare('UPDATE tournaments SET start_at=?,status=\'registering\' WHERE id=?').run(new Date(now).toISOString(),due.id);
 db.prepare('UPDATE play_rotation_slots SET start_at=? WHERE id=?').run(new Date(now).toISOString(),due.id);
 const running=db.prepare("SELECT id FROM play_rotation_slots WHERE id<>? LIMIT 1").get(due.id);
 db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(running.id);
 const before=db.prepare('SELECT id,format FROM play_rotation_slots WHERE id IN (?,?) ORDER BY id').all(due.id,running.id);
 createPlayRotation(db,{releasedFormats:['battle','flip'],createBot:()=>1,registerBot:()=>{}}).publish(now);
 assert.deepEqual(db.prepare('SELECT id,format FROM play_rotation_slots WHERE id IN (?,?) ORDER BY id').all(due.id,running.id),before);
 db.close();
});
test('restart does not duplicate a half-hour event, or charge a bot twice; humans have first claim on seats',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT \'registering\')');
 let count=0;
 const deps={createBot:k=>{db.prepare('INSERT INTO users VALUES(?)').run(k+1);return k+1;},registerBot:(id,t)=>{db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,id);count++;}};
 const now=Date.UTC(2026,10,30),rows=rotationRows(now);assert.equal(rows.length,48);
 assert.equal(new Set(rows.map(x=>x.id)).size,48);assert.equal(Date.parse(rows[47].start_at)-now,47*1800000);
 const first=rows[0];const a=createPlayRotation(db,deps);a.publish(now);a.publish(now);
 const t={...first,status:'registering'};db.prepare('INSERT INTO tourney_regs VALUES(?,?)').run(t.id,99);
 a.fillDue(t,now-1);assert.equal(count,0);
 a.fillDue(t,now);const b=createPlayRotation(db,deps);b.fillDue(t,now);
 assert.equal(count,botField(first)-1);assert.equal(db.prepare('SELECT count(*) n FROM tournaments').get().n,48);
 b.publish(now+1800000);assert.equal(db.prepare('SELECT count(*) n FROM tournaments').get().n,49);db.close();
});

test('gap coverage keeps canonical rows unchanged and creates at most one retryable paid Flip',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT \'registering\')');
 const deps={createBot:()=>1,registerBot:()=>{}};
 const now=Date.UTC(2026,11,2,12,7,30),rotation=createPlayRotation(db,deps);
 rotation.publish(now);
 const canonical=db.prepare("SELECT id,start_at FROM tournaments WHERE id NOT LIKE 'play-rotation-cover-%' ORDER BY start_at").all();
 assert.equal(canonical.length,48);

 db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(canonical[0].id);
 assert.deepEqual(rotation.ensureCoverage(now,t=>t.id===canonical[0].id),{created:false,id:canonical[0].id,reason:'running'},
   'a due canonical event starts and claims coverage before an extra is considered');
 assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,0);
 db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(canonical[0].id);

 const made=rotation.ensureCoverage(now,()=>false);
 assert.equal(made.created,true);
 const cover=db.prepare('SELECT * FROM tournaments WHERE id=?').get(made.id);
 assert.equal(cover.ruleset,'play_flip_go');assert.equal(cover.buyin,100);assert.equal(cover.fee,0);
 assert.equal(cover.start_at,new Date(now).toISOString());
 assert.deepEqual(db.prepare("SELECT id,start_at FROM tournaments WHERE id NOT LIKE 'play-rotation-cover-%' ORDER BY start_at").all(),canonical);

 assert.deepEqual(rotation.ensureCoverage(now,()=>false),{created:false,id:made.id,reason:'pending'});
 db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(made.id);
 assert.deepEqual(rotation.ensureCoverage(now+1,()=>true),{created:false,id:made.id,reason:'running'});

 const successor=rotation.ensureCoverage(now+2,()=>false);
 assert.equal(successor.created,true,'a stale RUNNING row cannot mask the gap');
 assert.notEqual(successor.id,made.id);
 assert.equal(db.prepare('SELECT ruleset FROM tournaments WHERE id=?').get(successor.id).ruleset,'play_mystery_battle',
  'a waiting Flip is replaced by the existing Battle gap format');
 const restarted=createPlayRotation(db,deps);
 assert.deepEqual(restarted.ensureCoverage(now+3,()=>false),{created:false,id:successor.id,reason:'pending'});
 assert.equal(db.prepare("SELECT COUNT(*) n FROM tournaments WHERE id LIKE 'play-rotation-cover-%'").get().n,2);
 db.close();
});

test('coverage creation rolls its slot back when the tournament row cannot be stored',()=>{
 const db=new DatabaseSync(':memory:');
 db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY);
 CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));
 CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering');`);
 const rotation=createPlayRotation(db,{createBot:()=>1,registerBot:()=>{}});
 db.exec("CREATE TRIGGER reject_cover BEFORE INSERT ON tournaments WHEN NEW.id LIKE 'play-rotation-cover-%' BEGIN SELECT RAISE(ABORT,'fixture refusal'); END");
 assert.throws(()=>rotation.ensureCoverage(Date.UTC(2026,11,2),()=>false),/fixture refusal/);
 assert.equal(db.prepare("SELECT COUNT(*) n FROM play_rotation_slots WHERE id LIKE 'play-rotation-cover-%'").get().n,0);
 db.close();
});

test('bots take every seat of each half-hour event except seats sold after the deal',()=>{
 const byKey=Object.fromEntries(rotationRows(Date.UTC(2026,11,6),{releasedFormats:['flip','battle','target','pko']}).map(f=>[f.key,botField(f)]));
 assert.deepEqual(byKey,{flip:12,battle:18,target:6,pko:9});
});

test('all alias expands to 16 distinct half-hour formats and waiting Flip never loops when battle is omitted',()=>{
 const all=releasedRotationFormats('all');
 assert.equal(all.length,16);
 assert.deepEqual(all.map(f=>f.key),[...FULL_CYCLE_FORMAT_KEYS]);
 assert.equal(48%all.length,0,'48 daily slots divide cleanly across 3 full cycles per UTC day');

 const db=new DatabaseSync(':memory:');
 db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY);CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,PRIMARY KEY(tournament_id,user_id));CREATE TABLE tournaments(id TEXT PRIMARY KEY,name,game,format,mode,ruleset,ticket,start_at,late_reg,max_players,starting_stack,blind_speed,buyin,fee,gtd,play_money,enabled,status DEFAULT 'registering',bounty INTEGER DEFAULT 0)");
 const rotation=createPlayRotation(db,{releasedFormats:['flip','pko'],createBot:()=>1,registerBot:()=>{}});
 const now=Date.UTC(2026,11,10,12,0,0);
 rotation.publish(now);
 const flipSlot=db.prepare("SELECT t.id FROM tournaments t JOIN play_rotation_slots s ON s.id=t.id WHERE s.format='flip' ORDER BY t.start_at LIMIT 1").get();
 db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(flipSlot.id);
 const cover=rotation.ensureCoverage(now+60_000,()=>false);
 assert.equal(cover.created,true);
 const coverRow=db.prepare('SELECT ruleset FROM tournaments WHERE id=?').get(cover.id);
 assert.equal(coverRow.ruleset,'play_holdem_pko','waiting Flip with battle omitted must pick a non-Flip playable cover instead of looping Flip');
 db.close();
});
