import test from 'node:test';
import assert from 'node:assert/strict';
import {retryResetGet} from '../../research/tournament-audit/audit-get.mjs';
const reset=()=>new TypeError('fetch failed',{cause:Object.assign(new Error('reset'),{code:'ECONNRESET'})});
test('audit GET repeats one connection-reset read with its original arguments',async()=>{
 let calls=0;const args=[];const get=retryResetGet(async(...a)=>{args.push(a);if(++calls===1)throw reset();return {status:200,data:{paid:76}};});
 const options={token:'disposable-token'};assert.deepEqual(await get('/read',options),{status:200,data:{paid:76}});assert.deepEqual(args,[['/read',options],['/read',options]]);
});
test('audit GET cannot loop or hide another error or an HTTP failure',async()=>{
 let calls=0;await assert.rejects(retryResetGet(async()=>{calls++;throw reset();})('/read'));assert.equal(calls,2);
 calls=0;const error=new Error('accounting assertion');await assert.rejects(retryResetGet(async()=>{calls++;throw error;})('/read'),e=>e===error);assert.equal(calls,1);
 calls=0;assert.deepEqual(await retryResetGet(async()=>{calls++;return {status:500};})('/read'),{status:500});assert.equal(calls,1);
});
