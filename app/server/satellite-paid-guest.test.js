import test from 'node:test';
import assert from 'node:assert/strict';
import run from './fixtures/satellite-paid-guest.json' with { type:'json' };
import { settleTargetStack } from './target-stack.js';

function replay({guestId, hands, ledger}) {
  const buyins = ledger.filter(r=>r.kind==='tourney_buyin');
  const stacks = new Map(buyins.map(r=>[r.user_id,1000]));
  assert.equal(buyins.length,7);
  assert.equal(stacks.size,7);
  assert.ok(buyins.every(r=>r.currency==='PLAY' && r.amount===-100));
  const grants = ledger.filter(r=>r.kind==='bot_entry_grant');
  assert.equal(grants.length,6);
  assert.ok(grants.every(r=>r.amount===100 && r.currency==='PLAY'));
  assert.deepEqual(new Set(grants.map(r=>r.user_id)),new Set([...stacks.keys()].filter(id=>id!==guestId)));
  assert.ok(stacks.has(guestId),'guest must pay');
  const balances = new Map([...stacks.keys()].map(id=>[id,id===guestId?100:0]));
  for (const r of ledger.filter(r=>r.currency==='PLAY')) {
    balances.set(r.user_id,balances.get(r.user_id)+r.amount);
    assert.equal(balances.get(r.user_id),r.balance_after);
  }
  let unassigned=0, guestHands=0;
  const awards=[];
  assert.equal(hands.length,10);
  assert.equal(new Set(hands.map(h=>h.id)).size,10);
  for(const h of hands) {
    const players=h.players.filter(p=>p.inHand);
    guestHands+=Number(players.some(p=>p.id===guestId));
    for(const p of players) assert.equal(stacks.get(p.id),p.stack+p.totalBet-p.win,h.id+' opening stack');
    for(const key of ['win','totalBet']) assert.equal(players.reduce((v,p)=>v+p[key],0),h.pot,h.id);
    // Every qualification in this capture has at most one surplus recipient.
    const result=settleTargetStack(players,1800), q=h.qualification;
    assert.deepEqual(result.awards,q?.awards??[],h.id);
    assert.deepEqual(result.transfers,q?.transfers??[],h.id);
    assert.equal(result.removed,q?.removed??0,h.id);
    assert.equal(result.unassigned,q?.unassigned??0,h.id);
    awards.push(...result.awards); unassigned+=result.unassigned;
    for(const p of result.players) stacks.set(p.id,p.stack);
  }
  assert.equal(guestHands,2);
  assert.deepEqual(awards,[6,9,7]);
  assert.deepEqual(ledger.filter(r=>r.kind==='satellite_win').map(r=>[r.user_id,r.currency,r.amount]),
    awards.map(id=>[id,'TICKET',1]),'ticket recipients');
  assert.deepEqual([...stacks].filter(([,v])=>v>0),[[8,1400]]);
  assert.equal(unassigned,200);
  assert.equal(1800*awards.length+unassigned+[...stacks.values()].reduce((a,b)=>a+b,0),7000);
}

test('seven-player satellite: paid guest, saved stacks and ticket recipients',()=>replay(run));
test('a missing guest buy-in fails even when their seat appears in history',()=>{
  const bad=structuredClone(run);
  bad.ledger=bad.ledger.filter(r=>r.user_id!==bad.guestId || r.kind!=='tourney_buyin');
  assert.throws(()=>replay(bad),{code:'ERR_ASSERTION'});
});
test('redirecting a ticket to the paid guest fails without changing the total',()=>{
  const bad=structuredClone(run);
  bad.ledger.find(r=>r.kind==='satellite_win').user_id=bad.guestId;
  assert.throws(()=>replay(bad),/ticket recipients/);
});
