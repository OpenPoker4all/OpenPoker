import test from 'node:test';
import assert from 'node:assert/strict';
import {mysteryBattleAwards} from './mystery-battle-settlement.js';
test('Rush knockouts never open an envelope',()=>{
 assert.deepEqual(mysteryBattleAwards('rush',[{id:1}],[],()=>{throw Error('unexpected draw')}),[]);
});
test('split last eligible pot shares a single final-table envelope; a side pot cannot claim it',()=>{
 const pots=[{eligible:[1,2,3],winners:[{id:2,invested:10},{id:3,invested:10}]},{eligible:[3,4],winners:[{id:4,invested:25}]}];
 let draws=0;
 const [award]=mysteryBattleAwards('final',[{id:1,totalBet:10}],pots,()=>{draws++;return 101});
 assert.equal(draws,1);assert.deepEqual(award.shares,[{id:2,amount:51},{id:3,amount:50}]);
});
