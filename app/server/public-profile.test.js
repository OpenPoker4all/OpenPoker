import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createPublicProfileStats} from './public-profile.js';

test('public trophies count unique non-satellite tournament-win receipts and rank ties deterministically',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT,banned INTEGER,deleted_at TEXT);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,mode TEXT,status TEXT DEFAULT 'completed');
    CREATE TABLE transactions(user_id INTEGER,kind TEXT,amount INTEGER,tournament_id TEXT);
    INSERT INTO tournaments(id,mode) VALUES('a1','STANDARD'),('a2','STANDARD'),('b1','STANDARD'),('b2','STANDARD'),
      ('satellite','SATELLITE'),('c1','STANDARD'),('c2','STANDARD'),
      ('x0','STANDARD'),('x1','STANDARD'),('x2','STANDARD'),('x3','STANDARD'),('x4','STANDARD');`);
  db.exec("INSERT INTO tournaments(id,mode,status) VALUES('running-win','STANDARD','running');");
  const user=db.prepare('INSERT INTO users VALUES(?,?,?,NULL)');
  user.run(1,'Alice',0);user.run(2,'Bob',0);user.run(3,'Cara',0);user.run(4,'Banned',1);user.run(5,'Aaron',0);
  const win=db.prepare("INSERT INTO transactions VALUES(?,'tourney_win',?,?)");
  win.run(1,100,'a1');win.run(1,100,'a1');win.run(1,50,'a2');
  win.run(2,100,'b1');win.run(2,0,'b2');win.run(2,100,'satellite');
  win.run(3,100,'running-win');win.run(3,0,'c1');win.run(3,100,'missing-tournament');
  for(let n=0;n<5;n++)win.run(4,100,'x'+n);
  db.prepare("INSERT INTO transactions VALUES(3,'tourney_payout',500,'c2')").run();
  const stats=createPublicProfileStats(db);
  assert.deepEqual(stats.read(1),{trophyCount:2,tournamentWinsRank:1,tournamentWinsMetric:'Unique non-satellite tournament wins'});
  assert.deepEqual(stats.read(2),{trophyCount:2,tournamentWinsRank:2,tournamentWinsMetric:'Unique non-satellite tournament wins'});
  assert.deepEqual(stats.read(3),{trophyCount:1,tournamentWinsRank:3,tournamentWinsMetric:'Unique non-satellite tournament wins'});
  assert.equal(stats.read(4),null);
  assert.deepEqual(stats.read(5),{trophyCount:0,tournamentWinsRank:null,tournamentWinsMetric:'Unique non-satellite tournament wins'},'no win, no rank');
  db.close();
});
