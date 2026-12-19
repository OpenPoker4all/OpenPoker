import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import {writeFixture} from '../server/test-helpers.js';

const artifacts=path.resolve(process.env.ARTIFACTS_DIR||'artifacts/tournament-roster');
fs.mkdirSync(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() });let browser;
const request=async(route,token,body)=>{
  const r=await fetch(sandbox.api+route,{method:'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},body:JSON.stringify(body)});
  const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;
};
try{
  const admin=await request('/api/auth/login',null,{login:'admin',password:sandbox.password});
  const id='large-roster-browser';
  await request('/api/admin/tournaments',admin.token,{id,name:'Roster browser fixture',buyin:0,fee:0,gtd:0,max_players:1000,status:'registering',start_at:new Date(Date.now()+3600000).toISOString()});
  // Disposable, free-entry registration fixture: this checks real read routes,
  // pagination and rendering, not paid admission or gameplay settlement.
  writeFixture(path.join(sandbox.directory,'data'),db=>{
    for(let i=1;i<=601;i++){
      const uid=db.prepare('INSERT INTO users(login,nick,password) VALUES(?,?,?) RETURNING id').get('rosterbrowser'+i,'Roster '+String(i).padStart(3,'0'),'disabled-fixture-password').id;
      db.prepare('INSERT INTO tourney_regs(tournament_id,user_id) VALUES(?,?)').run(id,uid);
    }
    db.prepare('UPDATE tournaments SET entrants=601 WHERE id=?').run(id);
  });
  const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||(fs.existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim()),headless:true,args:['--no-sandbox']});
  const errors=[];
  for(const width of [320,390,1280]){
    const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width,height:1000});
    await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},admin.token);
    await page.goto(sandbox.url+'/#/tournaments?id='+id);await page.waitForSelector('.ls',{hidden:true});
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length>=100);
    for(let count=100;count<601;count+=100){
      await page.$eval('.tl-right [role="status"]',e=>e.scrollIntoView({block:'center'}));
      await page.waitForFunction(min=>document.querySelectorAll('.tl-players tbody tr').length>=min,{},Math.min(601,count+100));
    }
    const rows=await page.$$eval('.tl-players tbody tr',rs=>rs.map(r=>[r.cells[0].textContent,r.cells[2].textContent]));
    assert.equal(rows.length,601);assert.equal(new Set(rows.map(r=>r[0])).size,601);
    assert.deepEqual(rows.at(-1),['601','Roster 601']);
    await page.type('.tl-search','Roster 601');
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===1 && document.querySelector('.tl-players tbody td')?.textContent==='601');
    if(!(await page.$eval('.tl-window',e=>e.scrollWidth<=e.clientWidth+1))){
      await page.screenshot({path:path.join(artifacts,`roster-overflow-${width}.png`),fullPage:true});
      console.log(JSON.stringify(await page.$$eval('.tl-window,.tl-col,.tl-pane,.tl-info,.tl-players',es=>es.map(e=>({class:e.className,width:e.clientWidth,scroll:e.scrollWidth})))));
      assert.fail('Roster lobby overflows at '+width);
    }
    await page.$eval('.tl-players',e=>e.scrollIntoView({block:'center'}));
    await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
    await page.screenshot({path:path.join(artifacts,`roster-search-${width}.png`),fullPage:true});
    await page.close();
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,widths:[320,390,1280],players:601,searchRank:601,allRanksUnique:true}));
}finally{await browser?.close();await sandbox.close();}
