import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { completedGoResults, finishedGoPlayers } from './flip-go-results.js';

const p = (id, seat, start, stack, win = 0) => ({id, nick:'Player '+id, seat, stack, totalBet:start-stack+win, win});
const h = (id, group, button, players, flight = '') => ({id, table_id:'tourney-event'+flight, players, meta:{button, tableSeats:8, goBustGroup:group, goAwards:[500,300,200]}});

test('completed Go standings use bust groups, opening stacks and button-relative ties', () => {
  const hands = [
    h(1, 0, 5, [p(1,0,1000,3000,3000),p(2,6,1000,0),p(3,1,1000,0)]),
    h(2, 0, 0, [p(4,4,500,0),p(5,2,1000,1500,1000)], '-1'),
    h(3, 3, 0, [p(1,0,3000,4500,1500),p(5,1,1500,0)]),
  ];
  assert.deepEqual(finishedGoPlayers(hands,5,{event:"event"})?.map(p=>[p.id,p.rank]),[[1,1],[5,2],[2,3],[3,4],[4,5]]);
});

test('a nine-player skipped Flip uses hand chronology and the nine-seat button', () => {
  const players = Array.from({length:9},(_,i)=>p(i+1,i,1000,i===0?9000:0,i===0?9000:0));
  const hands = [{id:1,table_id:'tourney-event',players,meta:{button:6}}];
  assert.deepEqual(finishedGoPlayers(hands,9,{event:"event",skipped:true})?.map(p=>p.id),[1,8,9,2,3,4,5,6,7]);
});

test('incomplete histories cannot invent a final ranking', () => {
  assert.equal(finishedGoPlayers([],3),null);
  assert.equal(finishedGoPlayers([h(1,0,0,[p(1,0,1000,2000,2000),p(2,1,1000,0)])],3,{event:'event'}),null);
  const missingGroup=h(1,0,0,[p(1,0,1000,2000,2000),p(2,1,1000,0)]);delete missingGroup.meta.goBustGroup;
  assert.equal(finishedGoPlayers([missingGroup],2,{event:"event"}),null);
});

test('numeric event IDs do not become the first flight index in a tied group', () => {
  const hands=[h(1,0,0,[p(1,0,1000,2000,2000),p(2,1,1000,0)]),h(2,0,0,[p(3,0,1000,2000,2000),p(4,1,1000,0)],'-1'),h(3,2,0,[p(1,0,2000,4000,4000),p(3,1,2000,0)])];
  for(const hand of hands)hand.table_id=hand.table_id.replace('tourney-event','tourney-event-2026');
  assert.deepEqual(finishedGoPlayers(hands,4,{event:'event-2026'})?.map(p=>p.id),[1,3,2,4]);
});

test('standings show actual award and deal credits without ranking by payout size', () => {
  const db=new DatabaseSync(':memory:');
  try {
    db.exec('CREATE TABLE users(id INTEGER,nick TEXT);CREATE TABLE flip_event_tables(event TEXT,session TEXT);CREATE TABLE flip_event_flights(event TEXT,session TEXT);CREATE TABLE flip_players(session_id TEXT,user_id INTEGER,state TEXT);CREATE TABLE hands(id INTEGER,table_id TEXT,players TEXT,meta TEXT,tournament_id TEXT);CREATE TABLE transactions(user_id INTEGER,amount INTEGER,currency TEXT,kind TEXT,tournament_id TEXT)');
    const hand=h(1,0,0,[p(1,0,1000,3000,3000),p(2,1,1000,0),p(3,2,1000,0)]);
    db.prepare('INSERT INTO hands VALUES(?,?,?,?,?)').run(hand.id,hand.table_id,JSON.stringify(hand.players),JSON.stringify(hand.meta),'event');
    const tx=db.prepare('INSERT INTO transactions VALUES(?,?,?,?,?)');
    tx.run(1,20,'PLAY','tourney_deal','event');tx.run(1,10,'PLAY','tourney_win','event');tx.run(2,50,'PLAY','tourney_deal','event');tx.run(3,20,'PLAY','tourney_payout','event');
    tx.run(1,900,'PLAY','tourney_refund','event');tx.run(1,900,'PLAY','tourney_win','other-event');
    assert.deepEqual(completedGoResults(db,'event',3)?.map(p=>[p.id,p.rank,p.payout,p.finished]),[[1,1,30,true],[2,2,50,true],[3,3,20,true]]);
    assert.equal(completedGoResults(db,'event',4),null);
    db.prepare('INSERT INTO users VALUES(?,?)').run(1,'Solo qualifier');tx.run(1,100,'PLAY','tourney_win','single');
    db.prepare('INSERT INTO flip_event_tables VALUES(?,?)').run('single','solo-flight');
    db.prepare('INSERT INTO flip_players VALUES(?,?,?)').run('solo-flight',1,'qualified');
    assert.deepEqual(completedGoResults(db,'single',1)?.map(p=>[p.id,p.rank,p.payout]),[[1,1,100]],'A single qualifier wins without a Go hand');
    db.prepare('INSERT INTO users VALUES(?,?)').run(2,'Wrong credited account');
    db.prepare('INSERT INTO flip_event_tables VALUES(?,?)').run('single-wrong','solo-flight');
    tx.run(2,100,'PLAY','tourney_win','single-wrong');
    assert.deepEqual(completedGoResults(db,'single-wrong',1)?.map(p=>[p.id,p.rank,p.payout]),[[1,1,0]],'A misdirected credit cannot change who qualified');
  } finally { db.close(); }
});

test('flight finishes distinguish a heads-up flight from a heads-up table and retain repeat entries',async()=>{
  const {withFlipFlightFinishes}=await import('./flip-go-results.js');
  const db=new DatabaseSync(':memory:');
  try{
    db.exec(`CREATE TABLE hands(tournament_id,table_id,hand_no,players);
      INSERT INTO hands VALUES('e','flip:a',2,'[{"id":2,"inHand":true,"stack":0}]'),
      ('other','flip:a',9,'[{"id":2,"inHand":true,"stack":0}]'),
      ('e','flip:b1',1,'[{"id":2,"inHand":true,"stack":0}]');
      CREATE TABLE users(id,nick); CREATE TABLE flip_players(session_id,user_id,state);
      CREATE TABLE flip_event_tables(event,flight,session); CREATE TABLE flip_event_flights(event,flight,session);
      INSERT INTO users VALUES(1,'winner'),(2,'runner'),(3,'other'),(4,'qualifier');
      INSERT INTO flip_event_tables VALUES('e',1,'a'),('e',2,'b1'),('e',2,'b2');
      INSERT INTO flip_players VALUES('a',1,'qualified'),('a',2,'eliminated'),
      ('b1',1,'qualified'),('b1',2,'eliminated'),('b2',3,'eliminated'),('b2',4,'qualified');`);
    const final=[{id:1,rank:1},{id:4,rank:2}];
    const rows=withFlipFlightFinishes(db,'e',final);
    assert.deepEqual(rows.slice(0,2),final);
    assert.deepEqual(rows.slice(2).map(p=>[p.id,p.rank,p.finish]),[
      [2,null,'Flight A, hand 2 · 2nd of 2; Flight B, hand 1 · Did not qualify'],[3,null,'Flight B · Did not qualify']]);
  }finally{db.close();}
});
