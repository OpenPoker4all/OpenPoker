import test from 'node:test';
import assert from 'node:assert/strict';
import {flipGoOpeningLevel,flipGoLevels} from './flip-go-blinds.js';
import {tournamentLevelBlinds} from './tournament-blinds.js';
import {PokerTable} from './table.js';
test('03:05 RO Go opens at the posted eighth level and advances to the ninth',()=>{
 const level=flipGoOpeningLevel(44500);
 assert.equal(level,8);
 assert.deepEqual(tournamentLevelBlinds({flipGoLevels:true},level),{sb:500,bb:1000,ante:125});
 assert.deepEqual(tournamentLevelBlinds({flipGoLevels:true},level+1),{sb:600,bb:1200,ante:150});
 assert.equal(flipGoLevels.length,62);
 assert.deepEqual(tournamentLevelBlinds({flipGoLevels:true},62),{sb:50000000,bb:100000000,ante:12500000});
});
test('five remaining from five qualifiers at eight minutes: 32,800 average, level eight',()=>{
  const first=flipGoOpeningLevel(32800);
  assert.equal(first,7);
  assert.deepEqual(tournamentLevelBlinds({flipGoLevels:true},first+1),{sb:500,bb:1000,ante:125});
});
test('TM6732959977 opening posts 1,300 chips to the observed five-player roles',()=>{
  // Normalize the observed clockwise dealer/SB/BB/UTG/CO roles, not native seat indices.
  const stacks=[33000,47000,22000,16000,19000];
  // Native lobby average spans ten qualifiers at two tables; these five stacks are table one only.
  const level=flipGoOpeningLevel(28400);
  assert.equal(level,6);
  assert.deepEqual(tournamentLevelBlinds({flipGoLevels:true},level),{sb:300,bb:600,ante:80});

  const table=new PokerTable({
    id:'native-go-opening-reference',name:'Native Go opening reference',game:'holdem',
    sb:100,bb:200,ante:0,seats:5,min_buyin:1,max_buyin:100000,
    tournament:{managed:true,flipGoLevels:true,level,blindEvery:5},
  });
  table.holdStart=true;
  stacks.forEach((stack,seat)=>assert.equal(table.sit({id:`p${seat}`,nick:`P${seat}`},seat,stack).ok,true));
  table.button=4; // Fix engine positions only; the native initial-dealer policy remains unproven.
  table.holdStart=false;
  table.startHand();

  assert.deepEqual({button:table.button,sbSeat:table.sbSeat,bbSeat:table.bbSeat},{button:0,sbSeat:1,bbSeat:2});
  assert.equal(table.pot,5*80,'per-player antes are dead money, outside the live bets');
  assert.deepEqual(table.seats.map(({player})=>player.bet),[0,300,600,0,0]);
  assert.deepEqual(table.seats.map(({player})=>player.stack),[32920,46620,21320,15920,18920],
    'the observed dealer, small blind, big blind, UTG and cutoff pay their own forced chips');
  assert.deepEqual(table.seats.map(({player})=>player.totalBet-player.bet),[80,80,80,80,80]);
  assert.equal(table.pot+table.totalBets(),5*80+300+600);
  assert.equal(table.seats.reduce((sum,{player})=>sum+player.stack+player.bet,table.pot),137000);
});
test('Go level 59 collects a 6M ante from each seat separately from live blinds',()=>{
  const table=new PokerTable({id:'go-59',name:'Go',game:'holdem',sb:100,bb:200,ante:0,
    seats:3,min_buyin:1,max_buyin:500_000_000,tournament:{managed:true,flipGoLevels:true,level:59,blindEvery:5}});
  table.holdStart=true;
  for(let i=0;i<3;i++) assert.ok(table.sit({id:String(i),nick:'Seat '+i},i,200_000_000).ok);
  table.button=2;
  table.holdStart=false;
  table.startHand();
  assert.equal(table.pot,18_000_000);
  assert.deepEqual(table.seats.map(s=>s.player.stack),[194_000_000,169_000_000,144_000_000]);
});

test('Go clock displays level 14 while level 13 bets remain live, then collects level 14 on the next deal', (t) => {
  const now = Date.UTC(2026, 11, 4, 0, 39);
  t.mock.timers.enable({apis:['Date'],now});
  const table = new PokerTable({id:'go-clock',name:'Go',game:'holdem',sb:1500,bb:3000,
    seats:6,min_buyin:1,max_buyin:100000,
    tournament:{managed:true,flipGoLevels:true,level:13,blindEvery:5,levelStartedAt:now-299999}});
  table.holdStart = true;
  for(let i=0;i<6;i++) assert.ok(table.sit({id:'p'+i,nick:'P'+i},i,40000).ok);
  table.holdStart = false;
  table.startHand(now);
  table.tick(now + 2);
  const state = table.snapshotFor();
  assert.equal(state.tournament.level,14);
  assert.deepEqual(state.tournament.clockBlinds,{sb:2000,bb:4000,ante:500});
  assert.deepEqual([state.sb,state.bb,state.ante],[1500,3000,350]);
  assert.equal(table.pot + table.totalBets(),6600);
  const previousDealer = table.button;
  for (let i=0;i<5;i++) assert.ok(table.act(table.actor,'fold').ok);
  table.tick(table.nextHandAt + 1);
  assert.equal(table.handNo,2);
  assert.equal(table.button,(previousDealer+1)%6);
  table.seats.forEach(({player},i) => {
    assert.equal(player.totalBet-player.bet,500);
    assert.equal(player.bet,i===(table.button+1)%6 ? 2000 : i===(table.button+2)%6 ? 4000 : 0);
  });
  assert.equal(table.pot + table.totalBets(),9000);
  assert.equal(table.seats.reduce((total,s)=>total+s.player.stack,9000),240000);
});

test('seven-handed Go level 13 rotates the button and preserves the 6,950 opening pot', () => {
  // PLAYGG mobile, Dec 4: same seven seats across two deals. Starting button
  // is fixed to compare relative positions; the initial draw was not observed.
  const table = new PokerTable({
    id: 'go-seven', name: 'Go', game: 'holdem', sb: 1500, bb: 3000,
    seats: 7, min_buyin: 1, max_buyin: 100000,
    tournament: { managed: true, flipGoLevels: true, level: 13, blindEvery: 5 },
  });
  table.holdStart = true;
  for (let i = 0; i < 7; i++) assert.ok(table.sit({id: 'p'+i, nick: 'P'+i}, i, 40000).ok);
  table.button = 6;
  table.holdStart = false;
  table.startHand();

  function checkOpening(hand, dealer, small, big) {
    assert.equal(table.handNo, hand);
    assert.deepEqual([table.button, table.sbSeat, table.bbSeat], [dealer, small, big]);
    const players = table.seats.map(s => s.player);
    players.forEach((p, i) => {
      assert.equal(p.bet, i === small ? 1500 : i === big ? 3000 : 0);
      assert.equal(p.totalBet - p.bet, 350);
    });
    const pot = table.pot + table.totalBets();
    assert.equal(pot, 6950);
    assert.equal(players.reduce((total, p) => total + p.stack, pot), 280000);
  }

  checkOpening(1, 0, 1, 2);
  // Synthetic folds settle the deal without a bust; the next button is engine-selected.
  for (let i = 0; i < 6; i++) assert.ok(table.act(table.actor, 'fold').ok);
  table.tick(table.nextHandAt + 1);
  checkOpening(2, 1, 2, 3);
});

test('paid guest changes from big blind to button when the Go blind level changes', (t) => {
  const opening = Date.UTC(2001,0,1), firstDeal = opening+298000, nextDeal = opening+310000;
  t.mock.timers.enable({apis:['Date'],now:firstDeal});
  const table = new PokerTable({id:'go-paid-guest', name:'Go', game:'holdem', sb:100, bb:200,
    seats:9,min_buyin:1,max_buyin:10000,
    tournament:{managed:true,flipGoLevels:true,level:1,blindEvery:5,levelStartedAt:opening}});
  table.holdStart = true;
  assert.ok(table.sit({id:'fixture-guest',nick:'Guest'},3,5000).ok);
  assert.ok(table.sit({id:'fixture-opponent',nick:'Opponent'},8,5000).ok);
  table.button=3; table.holdStart=false;
  table.startHand(firstDeal);
  const posts = () => [3,8].map(i => {
    const p=table.seats[i].player;
    return [p.totalBet-p.bet,p.bet];
  });
  assert.equal(table.button,8);
  assert.deepEqual(posts(),[[25,200],[25,100]]);
  const boundary = opening + 300000;
  t.mock.timers.setTime(boundary);
  table.tick(boundary);
  assert.deepEqual(posts(),[[25,200],[25,100]]);
  // Synthetic fold isolates blind assignment from card outcomes.
  assert.ok(table.act(table.actor,'fold').ok);
  t.mock.timers.setTime(nextDeal);
  table.tick(nextDeal);
  assert.equal(table.handNo,2);
  assert.equal(table.button,3);
  assert.deepEqual(posts(),[[30,120],[30,240]]);
});
