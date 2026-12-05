import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {score5,compareScores,bestHoldem,makeDeck} from './poker.js';

// Observed installed-client normal-deck rank order. No client table is bundled.
// See research/tournament-audit/normal-rank-reference.md for provenance and limits.
const referenceOrder='84eae62f2b7819c0e39eb57d779bef4fc6f0010fda60a6e53f8a621b4560c068';
const suits=['s','h','d','c'];
function verifyOrder(evaluate=score5){
 const classes=[];
 const add=(values,flush)=>{
  const cards=values.map((v,i)=>({v,r:'23456789TJQKA'[v-2],s:flush?'s':suits[i%4]}));
  assert.equal(new Set(cards.map(c=>c.r+c.s)).size,5);
  classes.push({score:evaluate(cards),key:values.slice().sort((a,b)=>b-a).join(',')+'|'+(flush?'f':'n')});
 };
 // Enumerate rank multisets mathematically; at most four of any rank exist.
 const enumerate=(values,next)=>{
  if(values.length===5){add(values,false);if(new Set(values).size===5)add(values,true);return;}
  for(let v=next;v<=14;v++)if(values.filter(x=>x===v).length<4)enumerate([...values,v],v);
 };
 enumerate([],2);
 assert.equal(classes.length,7462);assert.equal(new Set(classes.map(c=>c.key)).size,7462);
 classes.sort((a,b)=>compareScores(b.score,a.score));
 for(let i=1;i<classes.length;i++)assert.ok(compareScores(classes[i-1].score,classes[i].score)>0,'distinct rank classes must not tie');
 assert.equal(createHash('sha256').update(classes.map(c=>c.key).join('\n')+'\n').digest('hex'),referenceOrder);
 return new Map(classes.map((c,i)=>[c.key,i+1]));
}
test('all 7462 independently enumerated standard rank classes match the installed client order',()=>verifyOrder());
test('reference rank fingerprint rejects a changed four-of-a-kind strength',()=>{
 assert.throws(()=>verifyOrder(cards=>{const score=score5(cards);return score[0]===7?[6,...score.slice(1)]:score;}),{code:'ERR_ASSERTION'});
});

test('1000 deterministic seven-card deals select the best observed five-card class',()=>{
 const ranks=verifyOrder();let seed=20261130;
 const random=n=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed%n;};
 const key=cards=>cards.map(c=>c.v).sort((a,b)=>b-a).join(',')+'|'+(new Set(cards.map(c=>c.s)).size===1?'f':'n');
 for(let trial=0;trial<1000;trial++){
  const deck=makeDeck();for(let i=0;i<7;i++){const j=i+random(deck.length-i);[deck[i],deck[j]]=[deck[j],deck[i]];}
  const cards=deck.slice(0,7);let expected=Infinity;
  for(let a=0;a<3;a++)for(let b=a+1;b<4;b++)for(let c=b+1;c<5;c++)for(let d=c+1;d<6;d++)for(let e=d+1;e<7;e++)expected=Math.min(expected,ranks.get(key([cards[a],cards[b],cards[c],cards[d],cards[e]])));
  const actual=bestHoldem(cards.slice(0,2),cards.slice(2));assert.equal(ranks.get(key(actual.cards)),expected,'deal '+trial);
 }
});
