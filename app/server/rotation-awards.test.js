import test from 'node:test';
import assert from 'node:assert/strict';
import fixture from './fixtures/rotation-20261129.json' with { type: 'json' };
import { replayHoldem } from '../test-support/replay-rotation-hand.js';
import { TournamentRoom } from './tournament-room.js';
import { settleTargetStack } from './target-stack.js';
import { MYSTERY_BATTLE_ENVELOPES, mysteryBattleBountyActive } from './mystery-battle-runtime.js';

const [flip,battle,satellite] = fixture;
const positive = (event,kind) => event.ledger.filter(r=>r.kind===kind && r.amount>0);

function checkPlaces(event) {
  const final = event.hands.filter(h=>event.id===battle.id ? h.meta.mysteryBattle.stage==='final' : !h.flipRound);
  const out = [];
  for (const h of final) {
    const busted = h.players.filter(p=>p.inHand && !p.stack);
    // If multiple players bust together, the smaller starting stack places lower.
    const clockwise = p => (p.seat-h.meta.button+8)%9;
    busted.sort((a,b)=>a.totalBet-b.totalBet || clockwise(b)-clockwise(a));
    out.push(...busted.map(p=>p.id));
  }
  const survivors = final.at(-1).players.filter(p=>p.inHand && p.stack>0);
  assert.equal(survivors.length,1);
  const ranking = [survivors[0].id,...out.reverse()];
  const tournament = event.id===battle.id ? {mysteryBattle:true} : {
    flipGoFinal:true, legacyGoAwards:true, goQualifiers:ranking.length,
    prizePool:-event.ledger.filter(r=>r.kind==='tourney_buyin').reduce((n,r)=>n+r.amount,0),
  };
  const room = new TournamentRoom({id:event.id,seats:9,tournament,ops:{}});
  const expected = room.payouts().map(({place,amount})=>[ranking[place-1],amount,place===1?'tourney_win':'tourney_payout']);
  const paid = [...positive(event,'tourney_win'),...positive(event,'tourney_payout')].sort((a,b)=>b.amount-a.amount);
  assert.deepEqual(paid.map(r=>[r.user_id,r.amount,r.kind]),expected,event.id+' placements');
}

function checkBounties(event) {
  const expected = [];
  const draws = new Set();
  for (const h of event.hands) {
    const t = replayHoldem(h,new Map(h.players.map(p=>[p.id,p.stack+p.totalBet-p.win])));
    t.tournament = {mysteryBattle:true,mysteryBattleStage:h.meta.mysteryBattle.stage};
    if (!mysteryBattleBountyActive(t)) continue;
    t.bounty = 1; t.mystery = true; t.mysteryTier = () => 0;
    t.hooks.onBounty = (_,award) => {
      const env = event.envelopes.filter(e=>e.hand===h.hand_id && e.busted===award.bustedId);
      assert.equal(env.length,1,h.hand_id+' envelope');
      const {draw,amount} = env[0];
      assert.ok(!draws.has(draw)); draws.add(draw);
      assert.equal(amount,MYSTERY_BATTLE_ENVELOPES[draw]);
      for (const [i,share] of award.shares.entries())
        expected.push([share.winnerId,Math.floor(amount/award.shares.length)+Number(i<amount%award.shares.length),'mbr:'+event.id+':'+award.bustedId]);
    };
    for (const p of h.players.filter(p=>p.inHand && !p.stack)) t.payBounty(t.seats[p.seat].player,p.seat);
  }
  assert.equal(draws.size,8);
  assert.equal(event.envelopes.length,8);
  const receipts = positive(event,'mystery_bounty').map(r=>[r.user_id,r.amount,r.reference]);
  assert.deepEqual(receipts.sort(),expected.sort(),event.id+' knockout credits');
}

function checkTickets(event) {
  const tickets = [];
  for (const h of event.hands) {
    const ordered = h.players.slice().sort((a,b)=>(a.seat-h.meta.button+5)%6-(b.seat-h.meta.button+5)%6);
    tickets.push(...settleTargetStack(ordered,1800).awards.map(id=>[id,'TICKET',1]));
  }
  assert.deepEqual(positive(event,'satellite_win').map(r=>[r.user_id,r.currency,r.amount]),tickets,event.id+' tickets');
}

for (const [name,event,check,kind] of [
  ['Flip placements',flip,checkPlaces,'tourney_win'],
  ['Battle placements',battle,checkPlaces,'tourney_win'],
  ['knockout envelope recipients',battle,checkBounties,'mystery_bounty'],
  ['satellite tickets',satellite,checkTickets,'satellite_win'],
]) {
  test(name+' match the verified hand history',()=>check(event));
  test(name+' reject a different paid entrant receiving the same amount',()=>{
    const changed = structuredClone(event);
    const receipt = positive(changed,kind)[0];
    receipt.user_id = changed.ledger.find(r=>r.kind==='tourney_buyin' && r.user_id!==receipt.user_id).user_id;
    assert.throws(()=>check(changed),{code:'ERR_ASSERTION'});
  });
}
