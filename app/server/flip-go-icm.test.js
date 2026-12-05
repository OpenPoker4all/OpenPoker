import test from 'node:test';
import assert from 'node:assert/strict';
import {quoteGoDeal} from './flip-go-icm.js';
const quote=(stacks,prizes)=>quoteGoDeal(stacks.map((stack,id)=>({stack,id})),prizes).map(p=>p.amount);
test('heads-up keeps second prize and splits only the remaining jump by stack',()=>{
  assert.deepEqual(quote([1,3],[100,40]),[55,85]);
});
test('three-way ICM uses finishing probabilities for each prize jump',()=>{
  // A has 1/2 chance of first and 1/3 of second. B and C split the rest.
  assert.deepEqual(quote([2,1,1],[120,60,0]),[80,50,50]);
});
test('nine identical stacks split whole PLAY deterministically without losing chips',()=>{
  assert.deepEqual(quote(Array(9).fill(55000),[330,200,150,100,75,65,40,25,15]),[112,111,111,111,111,111,111,111,111]);
});
