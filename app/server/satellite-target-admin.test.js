import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { bindManagedSatelliteTarget } from './satellite-target-admin.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE play_rotation_slots(id TEXT PRIMARY KEY,start_at TEXT NOT NULL,format TEXT NOT NULL);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,name TEXT,mode TEXT,status TEXT,enabled INTEGER,play_money INTEGER,chip_economy INTEGER,private INTEGER,ruleset TEXT,start_at TEXT,entrants INTEGER,target_tournament_id TEXT,ticket TEXT);
    CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,entry_id TEXT);
    CREATE TABLE tourney_award_entries(tournament_id TEXT,user_id INTEGER,entry_id TEXT);
    CREATE TABLE transactions(tournament_id TEXT,kind TEXT);
    CREATE TABLE audit_log(actor TEXT,action TEXT,detail TEXT);`);
  const now = Date.now(), sourceStart = new Date(now + 3600000).toISOString(), targetStart = new Date(now + 7200000).toISOString();
  db.prepare('INSERT INTO play_rotation_slots VALUES(?,?,?)').run('source', sourceStart, 'target');
  db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('source','Source','SATELLITE','registering',1,1,0,0,'play_target_satellite',sourceStart,0,null,'target_stack:1800');
  db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)').run('target','Target','STANDARD','registering',1,1,0,0,'',targetStart,0,null,'');
  return db;
}

test('binds empty managed target-stack satellite and audits without changing ticket fields', () => {
  const db = fixture();
  const before = db.prepare('SELECT mode,status,enabled,play_money,chip_economy,private,ruleset,start_at,entrants,ticket FROM tournaments WHERE id=?').get('source');
  assert.deepEqual(bindManagedSatelliteTarget(db,{sourceId:'source',targetId:'target',actor:'a'}),{id:'source',target_tournament_id:'target'});
  const after = db.prepare('SELECT mode,status,enabled,play_money,chip_economy,private,ruleset,start_at,entrants,ticket,target_tournament_id FROM tournaments WHERE id=?').get('source');
  assert.deepEqual({...after,target_tournament_id:undefined}, {...before,target_tournament_id:undefined});
  assert.equal(after.target_tournament_id,'target');
  assert.equal(db.prepare('SELECT count(*) n FROM audit_log').get().n,1);
});

test('rejects booked, invalid, non-managed and unsafe targets', () => {
  for (const setup of [
    db => db.prepare("INSERT INTO tourney_regs VALUES('source',1,'x')").run(),
    db => db.prepare("UPDATE tournaments SET entrants=1 WHERE id='source'").run(),
    db => db.prepare("UPDATE tournaments SET status='running' WHERE id='source'").run(),
    db => db.prepare("UPDATE tournaments SET mode='STANDARD' WHERE id='source'").run(),
    db => db.prepare("UPDATE tournaments SET status='running' WHERE id='target'").run(),
  ]) { const db=fixture(); setup(db); assert.throws(()=>bindManagedSatelliteTarget(db,{sourceId:'source',targetId:'target'})); db.close(); }
});

test('rejects non-string target values instead of coercing them to unbind', () => {
  for (const targetId of [123, {}, [], true]) {
    const db = fixture();
    assert.throws(() => bindManagedSatelliteTarget(db, { sourceId: 'source', targetId }), /target tournament/i);
    assert.equal(db.prepare('SELECT target_tournament_id FROM tournaments WHERE id=?').get('source').target_tournament_id, null);
    db.close();
  }
});

