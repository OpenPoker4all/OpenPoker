import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { startServer, openFixtureDb } from './test-helpers.js';
import { completedTargetStackResults, completedTournamentResults } from './completed-tournament-results.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tourney_award_entries(tournament_id TEXT,user_id INTEGER,entry_id TEXT);
    CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT,country TEXT);
    CREATE TABLE transactions(user_id INTEGER,kind TEXT,currency TEXT,amount INTEGER,memo TEXT,session_id TEXT,tournament_id TEXT);
    INSERT INTO users VALUES(1,'Winner','ro'),(2,'Runner up','gb'),(3,'Third','');
  `);
  return db;
}

test('completed results preserve every saved finishing place and its payout', () => {
  const db = fixture();
  try {
    const put = db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?)');
    put.run(3, 'tourney_payout', 'PLAY', 0, 'Cup — finished 3rd', 'e3', 'cup');
    put.run(2, 'tourney_payout', 'PLAY', 300, 'Cup — finished 2nd', 'e2', 'cup');
    put.run(1, 'tourney_win', 'PLAY', 500, 'Tournament win: Cup', 'e1', 'cup');
    put.run(1, 'tourney_win', 'PLAY', 999, 'Tournament win: Other', 'x', 'other');
    assert.deepEqual(completedTournamentResults(db, { id: 'cup', entrants: 3, mode: 'STANDARD' }), [
      { id: 1, nick: 'Winner', rank: 1, stack: 0, table: null, isBot: false, finished: true, payout: 500 },
      { id: 2, nick: 'Runner up', rank: 2, stack: 0, table: null, isBot: false, finished: true, payout: 300 },
      { id: 3, nick: 'Third', rank: 3, stack: 0, table: null, isBot: false, finished: true, payout: 0 },
    ]);
  } finally { db.close(); }
});

test('satellite results attach the configured ticket to the proven winner', () => {
  const db = fixture();
  try {
    const put = db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?)');
    db.exec("INSERT INTO tourney_award_entries VALUES('sat',1,'e1'),('sat',2,'e2')");
    put.run(2, 'tourney_payout', 'USD', 0, 'Satellite — finished 2nd', 'e2', 'sat');
    put.run(1, 'tourney_win', 'USD', 0, 'Satellite ticket: Sunday Major', 'e1', 'sat');
    put.run(1, 'satellite_win', 'TICKET', 1, 'Satellite ticket: Sunday Major', 'e1', 'sat');
    assert.deepEqual(completedTournamentResults(db, { id: 'sat', entrants: 2, mode: 'SATELLITE', ticket: 'Sunday Major' })?.map(p => [p.rank, p.id, p.payout, p.ticket]), [
      [1, 1, 0, 'Sunday Major'], [2, 2, 0, undefined],
    ]);
    const bound=completedTournamentResults(db,{id:'sat',entrants:2,mode:'SATELLITE',ticket:'',target_tournament_id:'major'});
    assert.equal(bound[0].ticket,'Satellite ticket');assert.equal(bound[0].targetTournamentId,'major');
  } finally { db.close(); }
});

test('a reused house event id shows only the latest run of award receipts', () => {
  const db = fixture();
  try {
    const put = db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?)');
    db.exec("INSERT INTO users VALUES(4,'Fourth','')");
    put.run(4, 'tourney_payout', 'PLAY', 0, 'Cup — finished 4th', 'a4', 'cup');
    put.run(3, 'tourney_payout', 'PLAY', 0, 'Cup — finished 3rd', 'a3', 'cup');
    put.run(1, 'tourney_payout', 'PLAY', 200, 'Cup — finished 2nd', 'a1', 'cup');
    put.run(2, 'tourney_win', 'PLAY', 700, 'Tournament win: Cup', 'a2', 'cup');
    put.run(3, 'tourney_payout', 'PLAY', 0, 'Cup — finished 3rd', 'b3', 'cup');
    put.run(2, 'tourney_payout', 'PLAY', 300, 'Cup — finished 2nd', 'b2', 'cup');
    put.run(1, 'tourney_win', 'PLAY', 500, 'Tournament win: Cup', 'b1', 'cup');
    assert.deepEqual(completedTournamentResults(db, { id: 'cup', entrants: 3, mode: 'STANDARD' })?.map(p => [p.rank, p.id, p.payout]), [
      [1, 1, 500], [2, 2, 300], [3, 3, 0],
    ]);
  } finally { db.close(); }
});

test('incomplete histories and target-stack qualifiers never invent places', () => {
  const db = fixture();
  try {
    db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?,?,?)').run(1, 'tourney_win', 'PLAY', 500, 'Tournament win: Cup', 'e1', 'cup');
    assert.equal(completedTournamentResults(db, { id: 'cup', entrants: 3, mode: 'STANDARD' }), null);
    assert.equal(completedTournamentResults(db, { id: 'cup', entrants: 1, mode: 'SATELLITE', ticket: 'target_stack:1800' }), null);
  } finally { db.close(); }
});

test('target-stack results label qualifiers without inventing an order between them', () => {
  const db = fixture();
  try {
    db.exec('CREATE TABLE hands(id INTEGER,tournament_id TEXT,players TEXT,meta TEXT)');
    db.prepare('INSERT INTO hands VALUES(?,?,?,?)').run(1, 'sat', JSON.stringify([{id:1,nick:'Winner',seat:0,stack:1800,totalBet:200,win:1000},{id:3,nick:'Third',seat:1,stack:0,totalBet:1000,win:0}]), JSON.stringify({button:0,tableSeats:2,qualification:{awards:[1]}}));
    db.prepare('INSERT INTO hands VALUES(?,?,?,?)').run(2, 'sat', JSON.stringify([{id:2,nick:'Runner up',stack:1800,totalBet:200,win:1000}]), JSON.stringify({qualification:{awards:[2]}}));
    assert.deepEqual(completedTargetStackResults(db,{id:'sat',entrants:3}).map(p=>[p.id,p.rank,p.finish,p.ticket]),[[1,null,'Qualified','Satellite ticket'],[2,null,'Qualified','Satellite ticket'],[3,3,'3rd',undefined]]);
  } finally { db.close(); }
});

test('multi-seat satellite standings come from durable award receipts when hands are absent', () => {
  const db = fixture();
  try {
    db.exec("INSERT INTO transactions VALUES(3,'tourney_payout','PLAY',200,'Cup — finished 3rd','e3','sat'),(1,'tourney_win','PLAY',0,'','e1','sat'),(2,'tourney_win','PLAY',0,'','e2','sat')");
    db.exec(`INSERT INTO tourney_award_entries VALUES('sat',1,'e1'),('sat',2,'e2'),('sat',3,'new3')`);
    assert.equal(completedTournamentResults(db,{id:'sat',entrants:3,mode:'SATELLITE'}),null,
      'a previous edition must not fill a missing cash place');
    db.exec("UPDATE tourney_award_entries SET entry_id='e3' WHERE user_id=3");
    const rows = completedTournamentResults(db, { id: 'sat', entrants: 3, mode: 'SATELLITE', target_tournament_id: 'major', ticket: 'Seat' });
    assert.equal(rows[2].payout,200);
    assert.deepEqual(rows?.map(p => [p.id, p.rank, p.finish, p.ticket, p.targetTournamentId]), [
      [1, null, 'Qualified', 'Seat', 'major'], [2, null, 'Qualified', 'Seat', 'major'], [3,3,undefined,undefined,undefined],
    ]);
  } finally { db.close(); }
});

test('target-stack standings retain durable qualifiers without inventing finishing ranks', () => {
  const db = fixture();
  try {
    db.exec(`CREATE TABLE hands(id INTEGER,tournament_id TEXT,players TEXT,meta TEXT);
      ALTER TABLE transactions ADD COLUMN reference TEXT;
      INSERT INTO transactions(user_id,kind,currency,amount,tournament_id,reference) VALUES
        (1,'satellite_win','TICKET',1,'sat','current'),(2,'satellite_win','TICKET',1,'sat','current'),
        (3,'satellite_win','TICKET',1,'sat','old')`);
    const rows = completedTargetStackResults(db, { id: 'sat', entrants: 3 }, 'current');
    assert.deepEqual(rows?.map(p => [p.id, p.rank, p.finish]), [[1, null, 'Qualified'], [2, null, 'Qualified']]);
  } finally { db.close(); }
});

test('target-stack results leave out a seat that was never dealt a hand', () => {
  const db = fixture();
  try {
    db.exec('CREATE TABLE hands(id INTEGER,tournament_id TEXT,players TEXT,meta TEXT)');
    // The late entrant sat down during the only hand; that entry was given back, so the field is two.
    db.prepare('INSERT INTO hands VALUES(?,?,?,?)').run(1, 'sat', JSON.stringify([
      {id:1,nick:'Winner',seat:0,stack:2000,totalBet:1000,win:2000,inHand:true},
      {id:3,nick:'Second',seat:1,stack:0,totalBet:1000,win:0,inHand:true},
      {id:9,nick:'Late entrant',seat:2,stack:1000,totalBet:0,win:0,inHand:false},
    ]), JSON.stringify({button:0,tableSeats:6,qualification:{awards:[1]}}));
    assert.deepEqual(completedTargetStackResults(db,{id:'sat',entrants:2}).map(p=>[p.id,p.nick,p.rank,p.finish]),
      [[1,'Winner',null,'Qualified'],[3,'Second',2,'2nd']]);
  } finally { db.close(); }
});

test('completed knockout standings show earned credits for this run including the champion bounty', () => {
  const db = fixture();
  try {
    db.exec(`ALTER TABLE transactions ADD COLUMN created_at TEXT; ALTER TABLE transactions ADD COLUMN reference TEXT;
      INSERT INTO transactions(user_id,kind,currency,amount,memo,tournament_id,created_at) VALUES
        (1,'bounty','PLAY',999,'','cup','2025-01-01'),
        (1,'bounty','PLAY',125,'','cup','2026-01-02'),
        (1,'pko_winner_bounty','PLAY',875,'','cup','2026-01-02'),
        (2,'bounty','PLAY',250,'','other','2026-01-02'),
        (2,'tourney_payout','PLAY',0,'Cup — finished 2nd','cup','2026-01-02'),
        (1,'tourney_win','PLAY',1500,'Cup','cup','2026-01-02')`);
    const rows = completedTournamentResults(db, {id:'cup', mode:'BOUNTY', entrants:2, start_at:'2026-01-01'});
    assert.deepEqual(rows.map(p => [p.id, p.bounty, p.payout]), [[1,1000,1500],[2,0,0]]);
  } finally { db.close(); }
});

test('completed legacy bounty detail returns earned credits including zero', async () => {
  const srv = await startServer();
  const db = openFixtureDb(srv.dataDir);
  try {
    const { id } = db.prepare('SELECT id FROM tournaments LIMIT 1').get();
    db.prepare(`UPDATE tournaments SET status='completed', mode='BOUNTY', ruleset='', payout_curve='',
      start_at='2025-01-01', chip_economy=0, entrants=2, buyin=1000, bounty=500 WHERE id=?`).run(id);
    const credit = db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id)
      VALUES (?,?,'PLAY',?,0,?,?)`);
    credit.run(1, 'bounty', 1000, '', id);
    credit.run(2, 'tourney_payout', 0, 'Cup — finished 2nd', id);
    credit.run(1, 'tourney_win', 1500, 'Cup', id);
    const detail = await srv.get('/api/tournaments/' + id);
    assert.deepEqual(detail.data.players.map(p => [p.id, p.bounty]), [[1, 1000], [2, 0]]);
    db.prepare("UPDATE tournaments SET award_run='again' WHERE id=?").run(id);
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id,reference)
      VALUES (2,'bounty','PLAY',250,0,'',?,?)`).run(id, `bounty:${id}@2025-01-01#again:ko:2`);
    const reopened = await srv.get('/api/tournaments/' + id);
    assert.deepEqual(reopened.data.players.map(p => [p.id, p.bounty]), [[1, 0], [2, 250]]);
  } finally { db.close(); await srv.stop(); }
});

test('one legacy satellite ticket with a complete unkeyed field survives the entry migration', () => {
  const db = fixture();
  try {
    db.exec(`INSERT INTO transactions VALUES
      (2,'tourney_payout','PLAY',0,'Cup — finished 2nd',NULL,'old'),
      (1,'tourney_win','PLAY',0,'Seat',NULL,'old')`);
    const t = {id:'old',entrants:2,mode:'SATELLITE',target_tournament_id:'final'};
    assert.equal(completedTournamentResults(db,t)?.[0].targetTournamentId,'final');
    assert.equal(completedTournamentResults(db,{...t,award_run:'again'}),null);
    db.exec("INSERT INTO tourney_award_entries VALUES('old',1,'new')");
    assert.equal(completedTournamentResults(db,t),null);
  } finally { db.close(); }
});
