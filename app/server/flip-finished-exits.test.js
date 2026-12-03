import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {flipFinishedLobby} from './flip-finished-lobby.js';

test('finished standings identify each failed flight without inventing overall places',()=>{
 const db=new DatabaseSync(':memory:');
 try{
  db.exec(`CREATE TABLE users(id,nick,country);CREATE TABLE flip_play_entries(tournament_id,user_id,status);
    CREATE TABLE transactions(tournament_id,currency,kind,user_id,amount,memo);CREATE TABLE hands(tournament_id,table_id,hand_no,players,meta);
    INSERT INTO users VALUES(1,'Guest',''),(2,'Bot','');INSERT INTO flip_play_entries VALUES('x',1,'paid'),('x',2,'consumed');
    INSERT INTO transactions VALUES('x','PLAY','tourney_win',2,100,'winner');`);
  const hand=db.prepare('INSERT INTO hands VALUES(?,?,?,?,?)');
  for(const [event,flight,no] of [['x',1,2],['x',3,1],['other',2,5]])
    hand.run(event,'flip:session'+flight,no,JSON.stringify([{id:1,inHand:true,stack:0},{id:2,inHand:true,stack:1000}]),JSON.stringify({flight}));
  const [winner,guest]=flipFinishedLobby(db,'x',()=>false);
  assert.equal(winner.rank,1);assert.equal(winner.flightExits,undefined);
  assert.equal(guest.rank,null);assert.deepEqual(guest.flightExits,[{flight:1,hand:2},{flight:3,hand:1}]);
 }finally{db.close();}
});
