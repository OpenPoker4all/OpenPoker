import test from 'node:test';
import assert from 'node:assert/strict';
import { flipPosting } from './flip-posts.js';
import { flipBonus } from './flip-bonus.js';
test('three-card Flip Bonuses award extra tournament chips based on the purchased stack', () => {
  for (const [values,suits,extra] of [
    [[11,12,13],'hhh',20000], [[5,5,5],'hcs',15000], [[2,6,13],'ddd',10000],
    [[14,2,3],'dhs',10000], [[12,13,14],'shc',10000], [[13,14,2],'shc',0],
    [[7,7,2],'shc',0]
  ]) assert.equal(flipBonus(values.map((v,i)=>({v,s:suits[i]})),5000),extra);
});

test('observed Stage H later-hand flush adds ten thousand before discard',()=>{
  const cards=[14,7,5].map(v=>({v,s:'c'}));
  assert.equal(2525+flipBonus(cards,5000),12525);
});

test('all 22,100 three-card deals pay the posted bonus at each purchase size', () => {
  const ranks = '23456789TJQKA', sequence = 'A23456789TJQKA';
  const straights = new Set(Array.from({length:12}, (_,i) => [...sequence.slice(i,i+3)].sort().join('')));
  const deck = [...ranks].flatMap((r,i) => [...'cdhs'].map(s => ({r,s,v:i+2})));
  const counts = [0,0,0,0,0];
  for (let a=0;a<50;a++) for (let b=a+1;b<51;b++) for (let c=b+1;c<52;c++) {
    const cards = [deck[c],deck[a],deck[b]];
    const faces = cards.map(p=>p.r);
    const straight = straights.has(faces.sort().join(''));
    const flush = new Set(cards.map(p=>p.s)).size===1;
    const multiplier = straight && flush ? 4 : new Set(faces).size===1 ? 3 : straight || flush ? 2 : 0;
    counts[multiplier]++;
    for (let stacks=1;stacks<=5;stacks++)
      assert.equal(flipBonus(cards,1000*stacks),1000*stacks*multiplier);
  }
  assert.deepEqual(counts,[20184,0,1816,52,48]);
});

test('Stage B later-hand straight leaves the dealer 27,975 behind after the ante', () => {
  // Native Stage B capture, 2 Dec: 17,975 behind, then a 10,000 credit.
  // Purchase history is not visible; 5,000 is the inferred x2 baseline.
  const cards = [{v:12,s:'s'}, {v:11,s:'h'}, {v:10,s:'h'}];
  const credit = flipBonus(cards, 5000);
  assert.equal(credit, 10000);
  const post = gross => flipPosting([gross, 1000, 1000].map((stack,seat) =>
    ({seat,userId:seat+1,stack})), {button:0,level:1}).players[0];
  assert.equal(post(18000).behind, 17975);
  assert.deepEqual(post(18000+credit), {userId:1,seat:0,ante:25,blind:0,posted:25,behind:27975});
});
