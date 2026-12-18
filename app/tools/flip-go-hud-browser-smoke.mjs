#!/usr/bin/env node
// Local engine-generated showdown fixtures; no production accounts or game actions.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { PokerTable } from '../server/table.js';
const artifacts=path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/flip-go-hud');
await mkdir(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() });
let browser;
const checks=[];
const card=s=>({r:s[0],s:s[1],v:'23456789TJQKA'.indexOf(s[0])+2});
function fixture(user, tableId, runs, seats, handNo, shared=false) {
  const t=new PokerTable({id:tableId,name:'Board visibility',game:'holdem',seats,sb:1,bb:2,min_buyin:40,max_buyin:400,rakePercent:0});
  t.saveHand=()=>{};
  for(let i=0;i<seats;i++) t.sit({id:i===0?user.id:`fixture-${i}`,nick:i===0?'Hero':`Player ${i+1}`},i,100);
  t.button=2; t.handNo=handNo; t.street='turn';
  t.board=(shared?['As','Ks','Qs','Js']:['2c','3d','4h','9s']).map(card);
  t.deck=(shared?['8c','9h','Ts']:['5s','Ac','Kc']).slice(3-runs).map(card);
  const holes=shared?[['2c','3c'],['2d','3d']]:[['Ah','Ad'],['Kh','Kd']];
  t.seats.forEach((s,i)=>Object.assign(s.player,{inHand:true,folded:i>1,allIn:i<2,totalBet:i<2?100:0,bet:0,stack:i<2?0:100,acted:true,cards:(holes[i]||['6c','7d']).map(card),winAmount:0}));
  t.pot=200;
  t.runout();
  for (const id of [...(t.runRound?.asked || [])]) t.decideRuns(id, runs);
  const state=t.snapshotFor(user.id);
  assert.equal(state.boards.length,runs);
  assert.ok(state.allInEquity?.players.length === 2, 'Equity is captured before the live runout');
  assert.equal(state.result.byBoard.flat().reduce((sum,w)=>sum+w.amount,0),200);
  return state;
}
try {
  const response=await fetch(sandbox.api+'/api/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({login:`boards${Date.now()}`,nick:'Board Test',password:'disposable-board-test'})});
  assert.ok(response.ok);
  const account=await response.json();
  const hosted=await fetch(sandbox.api+'/api/tables/host',{method:'POST',headers:{'content-type':'application/json',authorization:`Bearer ${account.token}`},body:JSON.stringify({economy:'play_money',name:'Board fixture',game:'holdem',seats:6,sb:1,bb:2,min_buyin:40,max_buyin:400})});
  assert.ok(hosted.ok);
  const table=await hosted.json();
  const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath=process.env.CHROME_PATH || (existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim());
  browser=await puppeteer.launch({executablePath,headless:true,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage']});
  const page=await browser.newPage(); const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  await page.setViewport({width:1200,height:800,isMobile:false,hasTouch:false});
  await page.evaluateOnNewDocument(token=>{
    // Headless Linux has no pointer; model the native shell explicitly.
    if (sessionStorage.getItem('fixture.desktop') !== 'false') window.ggDesktop = {};
    localStorage.setItem('openpoker.revealAnimation','0'); sessionStorage.setItem('ggpoker.entered','1'); localStorage.setItem('ggpoker.token',token); localStorage.setItem('ggpoker.welcomeSeen','1'); localStorage.setItem('ggpoker.sound','0');
    const Native=window.WebSocket;
    window.WebSocket=class extends Native {
      constructor(url,protocols) {super(url,protocols);this.isFixtureTable=new URL(url,location.href).pathname==='/ws';if(this.isFixtureTable)window.fixtureSocket=this;}
      set onmessage(handler) {
        if(!this.isFixtureTable){super.onmessage=handler;return;}
        window.injectTable=message=>handler.call(this,new MessageEvent('message',{data:JSON.stringify(message)}));
        super.onmessage=event=>{if(!window.fixtureActive)handler.call(this,event);};
      }
    };
  },account.token);
  await page.goto(sandbox.url+'/#/table/'+encodeURIComponent(table.id)+'?observe=1');
  await page.waitForFunction(()=>typeof window.injectTable==='function');
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.ls',{hidden:true});
  const waiting = { ...fixture(account.user,table.id,2,6,1), street:'preflop', boards:null, result:null, allInEquity:null, actor:null, actionEndsAt:Date.now()+300000, actionTimeMs:300000 };
  waiting.players=waiting.players.map(p=>({...p,allIn:false,folded:false,stack:10000,winAmount:0}));
  await page.evaluate(state=>{window.fixtureActive=true;window.injectTable({type:'joined',tableId:state.id,seat:0,observe:false});window.injectTable({type:'state',state});},waiting);


  await page.evaluate(()=>{sessionStorage.setItem('fixture.desktop','false');window.ggDesktop=undefined;});
  for(const seats of [8,9]) for(const [width,height] of [[390,844],[320,700]]) {
    await page.setViewport({width,height,isMobile:true,hasTouch:true});
    const state={...waiting,seats,walletKind:'play_money',tournament:{name:'Flip & Go',prizePool:10000,level:5,playersLeft:47,nextPayout:51,nextPayoutJump:{place:41,amount:60}},actor:null};
    state.players=fixture(account.user,table.id,2,seats,seats).players.map(p=>({...p,allIn:false,folded:false,stack:10000,cards:p.isMe?['Ah','Ad']:['??','??'],winAmount:0}));
    await page.evaluate(state=>{window.fixtureActive=true;window.injectTable({type:'state',state});},state);
    await page.waitForSelector('.stage-portrait');
    await page.waitForSelector('.ls',{hidden:true});
    await new Promise(r=>setTimeout(r,500));
    const geometry=await page.evaluate(()=>{
      const hud=document.querySelector('.tt-hud');const r=hud.getBoundingClientRect();
      const overlaps=n=>{const b=n.getBoundingClientRect();return b.width&&b.height&&r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top;};
      return {text:hud.innerText,display:getComputedStyle(hud).display,visibility:getComputedStyle(hud).visibility,rect:r.toJSON(),overlaps:[...document.querySelectorAll('.seat .plate,.seat .pcard,.action-bar button')].filter(overlaps).map(n=>n.className)};
    });
    await page.screenshot({path:path.join(artifacts,`phone-${seats}-${width}.png`)});
    await writeFile(path.join(artifacts,`geometry-${seats}-${width}.json`),JSON.stringify(geometry,null,2));
    assert.equal(geometry.visibility,'visible');assert.notEqual(geometry.display,'none');assert.match(geometry.text,/51 chips/);assert.match(geometry.text,/60 chips/);assert.ok(!geometry.text.includes('$'));assert.deepEqual(geometry.overlaps,[]);
    checks.push({seats,width,height,geometry});
    const equityState={...state,allInEquity:{handNo:state.handNo,board:['7s','Jh','8s','5h'],estimated:false,samples:44,decimalPlaces:2,players:[{seat:0,percent:6.82},{seat:1,percent:93.18}]}};
    await page.evaluate(state=>window.injectTable({type:'state',state}),equityState);
    await page.waitForFunction(()=>[...document.querySelectorAll('.allin-equity b')].some(n=>n.textContent==='6.82%'));
    const equityLabels=await page.$$eval('.allin-equity b',nodes=>nodes.map(n=>n.textContent));
    assert.deepEqual(equityLabels,['6.82%','93.18%']);
    await page.screenshot({path:path.join(artifacts,`equity-${seats}-${width}.png`)});
    checks[checks.length-1].equityLabels=equityLabels;
  }
  assert.deepEqual(errors,[]);await writeFile(path.join(artifacts,'results.json'),JSON.stringify({checks,errors},null,2));console.log(JSON.stringify({ok:true,cases:checks.length,artifacts}));
}finally{await browser?.close();await sandbox.close();}
