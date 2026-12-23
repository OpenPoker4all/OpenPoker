import test from 'node:test';
import assert from 'node:assert/strict';
import { tournamentRecovery } from './tournament-recovery.js';

function setup() {
  const calls = [];
  const table = { cfg:{ tournamentId:'a' }, street:'idle', handNo:0,
    readySeats:()=>[1,2], maybeStart:()=>calls.push('start') };
  const room = { flights:[{id:'one'}], ops:{table:()=>table},
    anyHandInProgress:()=>false, pendingBusts:()=>[], rebuyUndecided:()=>false,
    tournament:{}, anyHandPending:()=>false, mttDealHolds:()=>false };
  const recover = tournamentRecovery();
  const run = (now,reason='No first hand') => recover([{id:'a',reason}],()=>room, now);
  return {room,table,calls,run};
}

test('retries once through the normal start gate after repeated observations of the same hand',()=>{
  const {run,calls,table}=setup();
  run(0);run(10000);assert.deepEqual(calls,[]);
  run(30000);run(60000);assert.deepEqual(calls,['start']);
  table.handNo++;run(90000);run(120000);
  assert.equal(calls.length,2);
});
test('never interrupts deals, breaks, payment holds, pending actions or unrelated tables',()=>{
  for (const change of [
    ({room})=>room.tournament.activeBreak={endAt:90000}, ({room})=>room.adminPaused=true, ({room})=>room.handForHand=true, ({room})=>room.winner=1,
    ({room})=>room.pendingBusts=()=>[1], ({room})=>room.anyHandInProgress=()=>true,
    ({room})=>room.rebuyUndecided=()=>true, ({table})=>table.cfg.tournamentId='other',
    ({table})=>table.street='river', ({table})=>table.financialError=true,
    ({table})=>table.nextHandAt=1, ({table})=>table.holdStart=true,
    ({table})=>table.readySeats=()=>[1], ({room})=>room.dealPaused=true,
  ]) {
    const f=setup();change(f);f.run(0);f.run(30000);assert.deepEqual(f.calls,[]);
  }
});
test('a clock gap or a different health alert cannot trigger a retry',()=>{
  const f=setup();f.run(0);f.run(30000,'Missing satellite destination');f.run(99000);assert.deepEqual(f.calls,[]);
});

test('a live PokerTable deals exactly once and still observes its normal service gate', async()=>{
  const { PokerTable } = await import('./table.js');
  for (const allow of [false,true]) {
    const f=setup();
    const table=new PokerTable({id:'one',tournamentId:'a',game:'holdem',seats:6,sb:1,bb:2,
      min_buyin:1,max_buyin:10000,rakePercent:0}, {canStartHand:()=>allow});
    f.room.ops.table=()=>table;
    table.holdStart=true;
    for (const id of [1,2]) assert.ok(table.sit({id,nick:'player'+id},id-1,1000).ok);
    table.holdStart=false;
    f.run(0); f.run(30000); f.run(60000);
    assert.equal(table.handNo,allow?1:0);
  }
});
