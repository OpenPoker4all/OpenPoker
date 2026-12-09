import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const hook=fileURLToPath(new URL('./audit-clock.cjs',import.meta.url));
const observe=extra=>{
 const env={...process.env,...extra};delete env.NODE_OPTIONS;
 const r=spawnSync(process.execPath,['--require',hook,'-e','console.log(JSON.stringify({now:Date.now(),constructed:+new Date(),shift:process.env.DANGG_AUDIT_CLOCK_SHIFT_MS}))'],{env,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);return JSON.parse(r.stdout);
};
test('the isolated replay clock starts outside the hourly break and children retain its offset',()=>{
 const a=observe({DANGG_AUDIT_CLOCK_SHIFT_MS:''});
 assert.equal(new Date(a.now).getUTCMinutes(),5);
 assert.ok(Math.abs(a.now-a.constructed)<10);
 const b=observe({DANGG_AUDIT_CLOCK_SHIFT_MS:a.shift});
 assert.ok(b.now>=a.now && b.now-a.now<5000,'Child and parent must share one advancing clock');
});
