import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import {startServer,sleep} from '../server/test-helpers.js';

const chrome=process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p));
assert.ok(chrome,'A local Chrome executable is required');
const srv=await startServer({env:{DANGG_PLAY_ROTATION:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'100'}});
const db=new DatabaseSync(join(srv.dataDir,'ggpoker.db'));
let browser;
try {
 const admin=await srv.login('admin','admin123');
 let source;
 for(let i=0;i<50&&!source;i++){
  const list=await srv.get('/api/admin/tournaments',{token:admin});
  source=list.data.tournaments.find(t=>t.managed_rotation_format==='target'&&t.status==='registering'&&Date.parse(t.start_at)>Date.now()+300000);
  if(!source)await sleep(100);
 }
 assert.ok(source,'A future managed satellite is published');
 const targetId='browser-bind-target';
 const made=await srv.post('/api/admin/tournaments',{token:admin,body:{
  id:targetId,name:'Browser Eligible Target',buyin:0,fee:0,gtd:0,
  start_at:new Date(Date.parse(source.start_at)+3600000).toISOString(),status:'registering',max_players:9,
  starting_stack:10000,blind_speed:8,late_reg:0,mode:'STANDARD',play_money:1,
 }});
 assert.equal(made.status,200,JSON.stringify(made.data));
 const before={...db.prepare('SELECT * FROM tournaments WHERE id=?').get(source.id)};
 const sourceTransactions=()=>db.prepare('SELECT count(*) n FROM transactions WHERE tournament_id=?').get(source.id).n;
 assert.equal(sourceTransactions(),0);
 browser=await puppeteer.launch({headless:true,executablePath:chrome,args:['--no-sandbox']});
 const page=await browser.newPage(),errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('dialog',async dialog=>{errors.push('Unexpected native dialog: '+dialog.type());await dialog.dismiss();});
 await page.setViewport({width:390,height:844,deviceScaleFactor:1,isMobile:true,hasTouch:true});
 await page.evaluateOnNewDocument((token,origin)=>{
  if(location.origin!==origin)return;
  localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');
 },admin,srv.base);
 const sourceSelector=`tr[data-tournament-id="${source.id}"]`;
 async function openList(reload=false){
  if(reload)await page.reload();else await page.goto(srv.base+'/#/admin');
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.admin-nav button',{visible:true});
  const buttons=await page.$$('.admin-nav button');
  const labels=await Promise.all(buttons.map(b=>b.evaluate(e=>e.textContent.trim())));
  const index=labels.findIndex(label=>label.includes('Tournaments'));assert.ok(index>=0,'Tournament navigation exists');
  await buttons[index].click();
  await page.waitForFunction(()=>[...document.querySelectorAll('.admin-title')].some(e=>e.textContent.trim()==='Tournaments'));
  await page.waitForSelector('.admin-table tbody tr');
  const row=await page.$(sourceSelector);
  assert.ok(row,'Tournament rows need stable IDs because scheduled tournament names repeat');
  return row;
 }
 async function targetButton(row,label){
  const buttons=await row.$$('button');
  for(const button of buttons)if((await button.evaluate(e=>e.textContent.trim()))===label){await button.scrollIntoView();await page.waitForFunction(el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));},{timeout:2000},button);return button;}
  assert.fail('Missing '+label+' control for '+source.id);
 }
 let row=await openList();
 assert.equal(await row.$eval('td.gold',e=>e.textContent.trim()),Number(source.buyin+source.fee).toLocaleString('en-US'),'Managed buy-in uses whole Play Money without a dollar sign');
 const opener=await targetButton(row,'Set target');
 await opener.click();
 const select='.modal select[aria-label="Target tournament"]';
 await page.waitForSelector(select,{visible:true});
 const options=await page.$$eval(select+' option',nodes=>nodes.map(n=>({value:n.value,text:n.textContent})));
 assert.ok(options.some(o=>o.value===targetId&&o.text.includes('Browser Eligible Target')),'The selector exposes the eligible tournament name');
 await page.select(select,targetId);
 await page.$eval('.modal',async el=>{await Promise.all(el.getAnimations().map(a=>a.finished));});
 const modal=await page.$('.modal'),bounds=await modal.boundingBox();
 assert.ok(bounds&&bounds.x>=-1&&bounds.x+bounds.width<=391,'The destination dialog fits the mobile viewport');
 if(process.env.MANAGED_TARGET_SCREENSHOTS){fs.mkdirSync(process.env.MANAGED_TARGET_SCREENSHOTS,{recursive:true});await page.screenshot({path:join(process.env.MANAGED_TARGET_SCREENSHOTS,'390-target-dialog.png')});}
 const [response]=await Promise.all([
  page.waitForResponse(r=>r.url().endsWith(`/api/admin/tournaments/${source.id}/satellite-target`)&&r.request().method()==='POST'),
  page.click('.modal-foot .btn-red'),
 ]);
 assert.equal(response.status(),200);assert.deepEqual(await response.json(),{id:source.id,target_tournament_id:targetId});
 await page.waitForSelector('.modal-backdrop',{hidden:true});
 const after={...db.prepare('SELECT * FROM tournaments WHERE id=?').get(source.id)};
 assert.equal(after.target_tournament_id,targetId);delete before.target_tournament_id;delete after.target_tournament_id;
 assert.deepEqual(after,before,'Only the destination field changes');assert.equal(sourceTransactions(),0,'Choosing a destination creates no money or ticket receipt');
 row=await openList(true);await(await targetButton(row,'Change target')).click();
 await page.waitForSelector(select,{visible:true});assert.equal(await page.$eval(select,e=>e.value),targetId,'Reload retains the exact selected destination');
 await page.click('.modal-foot .btn-dark');await page.waitForSelector('.modal-backdrop',{hidden:true});
 // A booked row is a disposable fixture for the lock; no game or wallet is fabricated.
 db.prepare('UPDATE tournaments SET entrants=1 WHERE id=?').run(source.id);
 row=await openList(true);assert.equal(await(await targetButton(row,'Change target')).evaluate(e=>e.disabled),true);
 assert.deepEqual(errors,[]);
 console.log(JSON.stringify({ok:true,width:390,source:source.id,target:targetId,realClicks:true,introFinished:true,exactReloadBinding:true,sourceTermsUnchanged:true,noFinancialReceipts:true,bookedControlDisabled:true}));
} catch(error) {
 if(browser){const pages=await browser.pages();const page=pages.at(-1);console.log('failure state',await page.evaluate(()=>({modal:document.querySelector('.modal')?.textContent?.slice(0,500),width:innerWidth,scrollX,scrollY,viewport:{x:visualViewport.offsetLeft,y:visualViewport.offsetTop,width:visualViewport.width,height:visualViewport.height,scale:visualViewport.scale},inert:[...document.querySelectorAll('[inert]')].map(e=>e.className)})));await page.screenshot({path:'/Volumes/XS1000/Work/dangg-playgg-reference/satellite-target-click-failure.png'});}
 throw error;
} finally {
 const process=browser?.process();
 try{await browser?.close();}finally{process?.stdout?.destroy();process?.stderr?.destroy();db.close();await srv.stop();}
}
