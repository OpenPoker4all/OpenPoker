import assert from 'node:assert/strict';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import {startServer} from '../server/test-helpers.js';
const errors=[];
const screenshots=process.env.FLIP_SCREENSHOTS || (process.env.CI ? 'artifacts/flip-entry' : null);
const srv=await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}}),db=new DatabaseSync(srv.dataDir+'/ggpoker.db');let browser;
try{
 const guest=(await srv.post('/api/auth/guest',{body:{}})).data,admin=await srv.login('admin','admin123');
 const r=await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',id:'flip-watch-browser',name:'Flip spectator verification',start_at:new Date(Date.now()+3600000).toISOString()}});assert.equal(r.status,200);
 db.exec("UPDATE tournaments SET status='running' WHERE id='flip-watch-browser';INSERT INTO flip_event_state VALUES('flip-watch-browser','multi');INSERT INTO flip_event_tables VALUES('flip-watch-browser',1,1,'watch-browser-session');");
 db.prepare("UPDATE tournaments SET start_at=? WHERE id='flip-watch-browser'").run(new Date(Date.now()-600000).toISOString());
 const now=new Date().toISOString();db.prepare("INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards) VALUES('watch-browser-session','finalized',?,?,?,'[]')").run(now,now,now);
 db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,state,hand) VALUES('watch-browser-session',?,0,26000,'qualified','[]')").run(guest.user.id);
 db.prepare('INSERT INTO flip_rounds(session_id,round_no,boards,discards,results) VALUES(?,?,?,?,?)').run('watch-browser-session',1,'[]','[]',JSON.stringify({posting:{button:0},seats:[{id:guest.user.id,hole:[{r:'9',s:'c'},{r:'T',s:'h'}]}],pot:26000,boards:[[{r:'A',s:'s'},{r:'K',s:'h'},{r:'2',s:'c'},{r:'3',s:'d'},{r:'4',s:'s'}]],gains:[{board:0,id:guest.user.id,amount:14000}],returns:[{key:guest.user.id,amount:12000}]}));
 db.prepare("UPDATE flip_sessions SET hand_metadata=? WHERE id='watch-browser-session'").run(JSON.stringify({button:7}));
 for(const [id,name,status,offset] of [['watch-old','Old spectator history','completed',-86400000],['watch-next','Next spectator event','registering',7200000]]){
  const made=await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',id,name,start_at:new Date(Date.now()+7200000).toISOString()}});assert.equal(made.status,200);
  db.prepare('UPDATE tournaments SET status=?,start_at=? WHERE id=?').run(status,new Date(Date.now()+offset).toISOString(),id);
 }
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
 for(const width of [320,390]){
  if(width===390){
   // Default watching chooses this active flight, whereas Tables must open the selected one.
   db.prepare("INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards) VALUES('watch-decoy','discard',?,?,?,'[]')").run(now,now,now);
   db.exec("INSERT INTO flip_event_tables VALUES('flip-watch-browser',3,1,'watch-decoy')");
   db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,state,hand) VALUES('watch-decoy',?,0,1000,'active','[]')").run(guest.user.id);
  }
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width,height:844});
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');localStorage.removeItem('ggpoker.tournamentFilters');sessionStorage.setItem('ggpoker.entered','1');},guest.token);
  await page.goto(srv.base+'/#/tournaments');await page.waitForSelector('.me-row');
  await page.waitForFunction(()=>document.querySelector('.me-row')?.textContent.includes('spectator verification'));
  assert.ok((await page.$eval('.me-row',e=>e.textContent)).includes('spectator verification'),'running tournament must appear before completed history and upcoming events');
  await page.waitForSelector('.ls-content:not([inert])');
  await page.waitForSelector('.ls',{hidden:true});
  await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await page.evaluate(async()=>{await document.fonts.ready;await Promise.all([...document.querySelectorAll('.me-row img')].map(img=>img.decode().catch(()=>{})));});
  const eventCards=await page.$$eval('.me-row',rows=>rows.map(row=>row.textContent));
  for(const name of ['Flip spectator verification','Old spectator history','Next spectator event'])assert.ok(eventCards.some(text=>text.includes(name)),`${name} card must be visible before filtering`);
  if(screenshots){
   fs.mkdirSync(screenshots,{recursive:true});
   for(const [name,file] of [['Flip spectator verification','live'],['Next spectator event','registering'],['Old spectator history','completed']]){
    const cards=await page.$$('.me-row');let card;for(const candidate of cards)if((await candidate.evaluate(e=>e.textContent)).includes(name)){card=candidate;break;}assert.ok(card,`${name} screenshot card must exist`);
    await card.screenshot({path:`${screenshots}/${width}-event-${file}.png`});
   }
   await page.$eval('div.me',e=>e.scrollTo(0,0));
  }
  const registration=await page.$eval('.me-row .late-registration-clock',e=>({text:e.textContent,color:getComputedStyle(e).color,box:e.getBoundingClientRect().toJSON()}));
  assert.match(registration.text,/^\d+:\d{2}$/,'running Flip must show its remaining flight-entry time');
  assert.equal(registration.color,'rgb(255, 90, 100)','registration countdown must be red');
  assert.ok(registration.box.width>0 && registration.box.x>=0 && registration.box.right<=width,'red countdown stays inside phone');
  await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
  const filterButton=await page.$('[aria-label="Filter events"]');await filterButton.scrollIntoView();
  await page.waitForFunction(()=>{const b=document.querySelector('[aria-label="Filter events"]');const r=b?.getBoundingClientRect();return r&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
  await filterButton.click();
  try{await page.waitForSelector('.mfs.in',{timeout:5000});}catch(e){console.log('Filter state:',await page.$eval('[aria-label="Filter events"]',e=>({pressed:e.getAttribute('aria-pressed'),html:e.outerHTML})));console.log(await page.$eval('body',e=>e.textContent.slice(0,1200)));throw e;}
  const statuses=await page.$$('.mfs-sheet [aria-label="Status"] [role="radio"]');
  for(const status of statuses)if((await status.evaluate(e=>e.textContent)).trim()==='Late reg'){await status.click();break;}
  await page.waitForFunction(()=>document.querySelector('.mfs-apply')?.textContent==='Show 1 event');
  await page.click('.mfs-apply');await page.waitForSelector('.mfs',{hidden:true});
  assert.ok((await page.$eval('.me-row',e=>e.textContent)).includes('spectator verification'),'Late reg filter keeps the running Flip with open flight entries');
  await page.waitForFunction(()=>{const row=document.querySelector('.me-row');if(!row)return false;const r=row.getBoundingClientRect();return row.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
  if(screenshots){fs.mkdirSync(screenshots,{recursive:true});await page.screenshot({path:screenshots+'/'+width+'-red-registration.png'});}
  if(width===320){
   await page.click('.me-row');await page.waitForSelector('.tl-window');
   const openWatch=()=>page.$eval('.tl-window',e=>[...e.querySelectorAll('button')].find(b=>b.textContent.trim()==='Watch').click());
   await openWatch();
   const waiting='[aria-label="Between flights"]';
   await page.waitForSelector(waiting+' button');
   const flights=(await srv.get('/api/tournaments/flip-watch-browser/flip-flights',{token:guest.token})).data.flights;
   const next=flights.find(f=>f.phase==='registering');
   assert.equal(await page.$eval(waiting+' time',e=>e.dateTime),new Date(next.closesAt).toISOString());
   await page.$eval('[aria-label="Close Flip table"]',b=>b.click());await page.waitForSelector('.tl-window');
   assert.ok((await page.$eval('.tl-window',e=>e.textContent)).includes('Flip spectator verification'));
   await openWatch();await page.waitForSelector(waiting+' button');
   await page.locator(waiting+' button').click();
   await page.waitForSelector('dialog.flip-entry-dialog[open]');
   assert.equal(await page.$eval('.flip-entry-dialog h2',e=>e.textContent),'Flip spectator verification');
   await page.keyboard.press('Escape');
   await page.waitForSelector('.flip-entry-dialog',{hidden:true});
  }
  // Open the lobby during the final hand's display period on each viewport.
  db.prepare("UPDATE flip_sessions SET discard_opens_at=? WHERE id='watch-browser-session'").run(new Date(Date.now()+38000).toISOString());
  if(width!==320)await page.click('.me-row');await page.waitForSelector('.tl-window');
  if(width===390){
   const tabs=await page.$$('button');for(const button of tabs)if((await button.evaluate(e=>e.textContent)).trim()==='Tables'){await button.click();break;}
   await page.waitForSelector('.tl-watch');await page.click('.tl-watch');
  }else{
  // The lobby re-renders while the test waits, so find Watch again at click time and retry if it was replaced.
  for(let attempt=1;;attempt++){try{await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));const watch=(await page.waitForFunction(()=>{const b=[...document.querySelectorAll('.tl-btn')].find(b=>b.textContent.trim()==='Watch');if(!b)return null;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))?b:null;})).asElement();assert.ok(watch);await watch.click();break;}catch(e){if(attempt>=5||!/detached/i.test(e.message))throw e;}}
  }
  try{await page.waitForSelector('[aria-label="Watch Flip Stage"] [aria-label="Last Flip showdown"]',{timeout:10000});}catch(e){console.log(await page.$eval('[aria-label="Watch Flip Stage"]',e=>e.textContent).catch(()=> 'Watch dialog missing'));throw e;}
  const text=await page.$eval('[aria-label="Watch Flip Stage"]',e=>e.textContent);assert.ok(text.includes('26,000'));assert.ok(text.includes('A♠'));assert.ok(text.includes('Kept hand: 9♣ · T♥'));assert.ok(text.includes('won 14,000'));assert.ok(!text.includes('Choose your discard'));
  assert.equal(await page.$eval('.flip-scene-pot strong',e=>e.textContent),'14,000','uncalled chips must not inflate the contested pot');
  assert.ok(text.includes('12,000'),'uncalled return remains visible');
  assert.equal(await page.$eval('[aria-label="Seat 1 position"]',e=>e.textContent),'D','the settled hand keeps its own dealer marker');
  assert.equal(await page.$$('.flip-scene-position').then(x=>x.length),1,'the prepared next-hand button must not be shown');
  assert.equal(await page.$$('.flip-table-scene .flip-scene-seat').then(x=>x.length),8,'spatial table must retain eight seat positions');
  assert.ok(await page.$eval('.flip-stage-card',e=>e.scrollWidth<=e.clientWidth+1),'horizontal overflow');
  // General Watch follows play; the explicit Tables selection stays pinned.
  db.prepare("INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards) VALUES('watch-other','discard',?,?,?,'[]')").run(now,now,now);
  db.exec("INSERT INTO flip_event_tables VALUES('flip-watch-browser',2,1,'watch-other')");
  db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,state,hand) VALUES('watch-other',?,0,1000,'active','[]')").run(guest.user.id);
  const deals=['6h5c7s','Qc8c3d','As9h2c','Ac8d4s','Kd3s2h','9d9c9s','JhThQh','Tc4d3c'];
  assert.equal(new Set(deals.flatMap(d=>d.match(/../g))).size,24,'fixture must deal distinct cards');
  const toCards=deal=>deal.match(/../g).map(c=>({r:c[0],s:c[1],v:'23456789TJQKA'.indexOf(c[0])+2}));
  db.prepare("UPDATE flip_players SET hand=?,purchased_stack=1000 WHERE session_id='watch-other'").run(JSON.stringify(toCards(deals[0])));
  for(let seat=1;seat<8;seat++){
   const user=(await srv.post('/api/auth/guest',{body:{}})).data.user;
   db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,state,hand,purchased_stack) VALUES('watch-other',?,?,1000,'active',?,1000)").run(user.id,seat,JSON.stringify(toCards(deals[seat])));
  }
  await page.waitForFunction(n=>document.querySelector('[aria-label="Flip table"]')?.options.length===n,{},width===390?3:2);
  assert.equal(await page.$eval('[aria-label="Flip table"]',e=>e.value),width===390?'watch-browser-session':'watch-other','only explicit table choices stay pinned');
  const opened=Date.now()-60000;
  db.prepare("UPDATE flip_sessions SET discard_opens_at=?,deadline=? WHERE id='watch-other'").run(new Date(opened).toISOString(),new Date(Date.now()+30000).toISOString());
  await page.evaluate(t=>{Date.now=()=>t;},opened+1500);
  await page.select('[aria-label="Flip table"]','watch-other');
  await page.waitForFunction(()=>document.querySelector('[aria-label="Flip table players"]')?.textContent.includes('1,000'));
  await page.waitForSelector('.flip-scene-bonus');
  assert.equal(await page.$$('.flip-table-scene .flip-scene-seat:not(.vacant)').then(x=>x.length),8);
  assert.equal(await page.$$('.flip-table-scene .pcard').then(x=>x.length),24,'each visible Flip hand has three face-up cards');
  const badges=await page.$$eval('.flip-scene-seat',seats=>seats.map(s=>s.querySelector('.flip-scene-bonus')?.textContent??null));
  assert.deepEqual(badges,['Bonus ×2 · +2,000',null,null,null,null,'Bonus ×3 · +3,000','Bonus ×4 · +4,000',null]);
  assert.equal(await page.$eval('.flip-scene-seat.place-0 .flip-scene-plate span',e=>e.textContent),'1,000','show the old stack during the badge');
  assert.equal(await page.$$('.flip-table-scene [aria-label^="Settled board"]').then(x=>x.length),0,'discard view must not display stale settled boards');
  if(screenshots){fs.mkdirSync(screenshots,{recursive:true});await page.screenshot({path:screenshots+'/'+width+'-flip-table.png'});}
  await page.evaluate(t=>{Date.now=()=>t;},opened+3600);
  await page.waitForFunction(()=>!document.querySelector('.flip-scene-bonus')&&document.querySelector('.place-0 .flip-scene-plate span')?.textContent==='3,000');
  assert.deepEqual(await page.$$eval('.flip-scene-credit',nodes=>nodes.map(n=>n.textContent)),['+2,000','+3,000','+4,000']);
  await page.evaluate(t=>{Date.now=()=>t;},opened+4500);
  await page.waitForFunction(()=>!document.querySelector('.flip-scene-credit')&&document.querySelector('.place-0 .flip-scene-plate span')?.textContent==='3,000');
  await page.close();db.exec("DELETE FROM flip_event_tables WHERE session='watch-other';DELETE FROM flip_players WHERE session_id='watch-other';DELETE FROM flip_sessions WHERE id='watch-other'");
 }
 assert.deepEqual(errors,[]);
 console.log('PASS: running event first, guest Watch, settled boards/awards, no discard controls, 320/390 widths');
}finally{
 const child=browser?.process();
 try{await browser?.close();}finally{
  // Chrome helpers can inherit both output pipes after the browser itself exits.
  child?.stdout?.destroy();child?.stderr?.destroy();
  db.close();await srv.stop();
 }
}
