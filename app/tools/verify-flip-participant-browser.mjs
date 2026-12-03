import assert from 'node:assert/strict';
import {resolveFlipBoards,discardOne} from '../server/flip.js';
import {flipPosting} from '../server/flip-posts.js';
import fs from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import puppeteer from 'puppeteer-core';
import {startServer} from '../server/test-helpers.js';

const srv=await startServer({env:{GGPOKER_FLIP_LIVE_ENABLED:'1',GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});
const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');let browser;
const cards=s=>s.match(/../g).map(c=>({r:c[0],s:c[1],v:'23456789TJQKA'.indexOf(c[0])+2}));
try{
 const admin=await srv.login('admin','admin123'),errors=[];
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
 for(const width of [320,390]){
  const id='flip-participant-'+width,session='participant-'+width;
  assert.equal((await srv.post('/api/admin/tournaments',{token:admin,body:{preset:'play_flip_go',id,name:'Flip participant verification',buyin:100,fee:0,start_at:new Date(Date.now()+3600000).toISOString()}})).status,200);
  const field=[];
  for(let seat=0;seat<8;seat++){
   const guest=(await srv.post('/api/auth/guest',{body:{}})).data;
   // Disposable fixture funds; the purchase itself goes through the real ledger API.
   db.prepare('UPDATE users SET balance=400*100 WHERE id=?').run(guest.user.id);
   const purchase=await srv.post(`/api/tournaments/${id}/register`,{token:guest.token,body:{flight:1,stacks:1}});
   assert.equal(purchase.status,200,JSON.stringify(purchase.data));
   field.push(guest);
  }
  const hero=field[5],wallet=db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(hero.user.id).play_chips;
  assert.equal(wallet,300);
  db.prepare("UPDATE tournaments SET status='running',start_at=? WHERE id=?").run(new Date(Date.now()-600000).toISOString(),id);
  db.prepare("INSERT INTO flip_event_state VALUES(?,'multi')").run(id);
  db.prepare('INSERT INTO flip_event_tables VALUES(?,1,1,?)').run(id,session);
  const now=new Date().toISOString(),deadline=new Date(Date.now()+600000).toISOString();
  db.prepare("INSERT INTO flip_sessions(id,state,deadline,created_at,updated_at,boards) VALUES(?,'discard',?,?,?,'[\"UNREVEALED\"]')").run(session,deadline,now,now);
  const deals=['AsKd2c','AhQd3c','AcJd4c','AdTd5c','Ks9d6c','3h4h5h','Kh8d7c','Kc7d8c'];
  field.forEach((g,seat)=>db.prepare("INSERT INTO flip_players(session_id,user_id,seat,stack,purchased_stack,state,hand) VALUES(?,?,?,1000,1000,'active',?)").run(session,g.user.id,seat,JSON.stringify(cards(deals[seat]))));
  const posting=flipPosting(field.map((g,seat)=>({userId:g.user.id,seat,stack:seat===5?5000:1000})),{button:5,level:1});
  const dealOpened=Date.now()-60000;
  db.prepare('UPDATE flip_sessions SET hand_metadata=?,discard_opens_at=? WHERE id=?').run(JSON.stringify(posting),new Date(dealOpened).toISOString(),session);
  const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width,height:844});
  await page.evaluateOnNewDocument((token,origin)=>{if(location.origin!==origin)return;localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},hero.token,srv.base);
  const open=async(beforeEnter)=>{
   console.log(width,'opening player table');
   const url=srv.base+'/#/tournaments?id='+id;
   // A hash-only navigation can preserve the previous dialog's React state.
   await page.goto('about:blank');await page.goto(url);
   await page.waitForFunction(()=>!!document.querySelector('.tl-window'));
   const play=await page.waitForFunction(()=>[...document.querySelectorAll('.tl-btn')].find(e=>e.textContent.trim()==='Go to Table'));
   await play.asElement().scrollIntoView();
   await page.waitForFunction(()=>{const b=[...document.querySelectorAll('.tl-btn')].find(e=>e.textContent.trim()==='Go to Table'),r=b?.getBoundingClientRect();return r&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
   beforeEnter?.();await play.asElement().click();await page.waitForSelector('[aria-label="Flip Stage"] .flip-table-scene');
  };
  await open();
  assert.equal((await page.$$('.flip-table-scene .pcard')).length,24);
  assert.equal((await page.$$('.flip-table-scene .flip-scene-seat:not(.vacant)')).length,8);
  // Drive the display clock only. The real API supplies the persisted deal time.
  for(const [ms,count] of [[500,0],[900,8],[1100,16],[1300,24]]){
   await page.evaluate(t=>{Date.now=()=>t;},dealOpened+ms);
   await page.waitForFunction(n=>document.querySelector('[aria-label="Posted Flip pot"] strong')?.textContent==='500'&&document.querySelectorAll('.flip-table-scene .pcard').length===n,{timeout:5000},count);
  }
  console.log(width,'posted pot visible before 0/1/2/3 cards per seat');
  const checkStack=async(amount,badge)=>page.waitForFunction((amount,badge)=>{
   const seat=document.querySelector('.flip-scene-seat.place-5');
   return seat?.querySelector('.flip-scene-plate span')?.textContent===amount&&!!seat.querySelector('.flip-scene-bonus')===badge;
  },{timeout:5000},amount,badge);
  await page.evaluate(t=>{Date.now=()=>t;},dealOpened+1500);
  await checkStack('975',true);
  await page.evaluate(t=>{Date.now=()=>t;},dealOpened+3750);
  await checkStack('4,975',false);
  await open(); // A new document restores the real clock, beyond the bonus window.
  await checkStack('4,975',false);
  const heroPlate=await page.$eval('.flip-scene-seat.place-5',e=>e.textContent);
  assert.ok(heroPlate.includes('You · '+hero.user.nick)&&heroPlate.includes('4,975'));
  for(let seat=0;seat<8;seat++)assert.ok((await page.$eval('.flip-scene-seat.place-'+seat,e=>e.textContent)).includes(field[seat].user.nick));
  assert.equal((await page.$$('.flip-scene-board')).length,0);
  assert.ok(!(await page.$eval('[aria-label="Flip Stage"]',e=>e.textContent)).includes('UNREVEALED'));
  assert.ok(await page.$eval('.flip-stage-card',e=>e.scrollWidth<=e.clientWidth+1));
  assert.equal(await page.$eval('[aria-label="Posted Flip pot"] strong',e=>e.textContent),'500');
  assert.ok((await page.$eval('.flip-scene-seat.place-5 [aria-label$="position"]',e=>e.textContent)).includes('D'));
  assert.ok((await page.$eval('.flip-scene-seat.place-6',e=>e.textContent)).includes('SB'));
  assert.ok((await page.$eval('.flip-scene-seat.place-7',e=>e.textContent)).includes('BB'));
  console.log(width,'table assertions passed');
  let cutoff;
  await open(()=>{
   const now=Date.now();cutoff=now+3400;
   db.prepare('UPDATE flip_sessions SET discard_opens_at=?,deadline=? WHERE id=?').run(new Date(now).toISOString(),new Date(cutoff).toISOString(),session);
  });
  assert.equal((await page.$$('.flip-table-scene .pcard')).length,24,'all cards visible on late entry to table');
  const discard=await page.$('[aria-label="Discard 4h"]');await discard.scrollIntoView();
  await page.waitForFunction(()=>{const b=document.querySelector('[aria-label="Discard 4h"]'),r=b?.getBoundingClientRect();return r&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});
  const [submitted]=await Promise.all([page.waitForResponse(r=>r.url().endsWith('/flip-stage')&&r.request().method()==='POST'),discard.click()]);
  assert.equal(submitted.status(),200);await page.waitForFunction(()=>document.querySelector('[aria-label="Discard 4h"]')?.disabled);
  console.log(width,'late reconnect discard accepted; milliseconds remaining at response:',cutoff-Date.now());
  db.prepare('UPDATE flip_sessions SET deadline=? WHERE id=?').run(deadline,session);
  assert.equal(db.prepare('SELECT discarded FROM flip_players WHERE session_id=? AND user_id=?').get(session,hero.user.id).discarded,'1');
  await open();assert.ok(await page.$eval('[aria-label="Discard 4h"]',e=>e.disabled&&e.dataset.discarded==='true'));
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(hero.user.id).play_chips,wallet);
  if(process.env.FLIP_SCREENSHOTS){
   await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
   await page.waitForSelector('.ls',{hidden:true});
   fs.mkdirSync(process.env.FLIP_SCREENSHOTS,{recursive:true});
   await page.screenshot({path:process.env.FLIP_SCREENSHOTS+'/'+width+'-participant.png',fullPage:true});
  }
  // A real two-board settlement is shown on the same player's table. Only
  // the disposable presentation timestamps are stretched to avoid flaky boundaries.
  const result=resolveFlipBoards(field.map((g,seat)=>({id:g.user.id,stack:seat===5?5000:1000,hole:discardOne(cards(deals[seat]),seat===5?1:2)})),['2s2h2d3s3d','4s4d5s5d6s'].map(cards),[]);
  assert.equal(result.pot,12000);
  result.posting=posting;
  db.prepare('INSERT INTO flip_rounds VALUES(?,?,?,?,?)').run(session,1,JSON.stringify(result.boards),'[]',JSON.stringify(result));
  db.prepare('UPDATE flip_sessions SET hand_metadata=? WHERE id=?').run(JSON.stringify({button:7}),session);
  db.prepare("UPDATE flip_players SET state='eliminated',stack=0,hand='[\"NEXT-HAND-SECRET\"]' WHERE session_id=?").run(session);
  for(const winner of result.winners)db.prepare("UPDATE flip_players SET state='active',stack=? WHERE session_id=? AND user_id=?").run(winner.stack,session,winner.id);
  const timing=(elapsed)=>db.prepare('UPDATE flip_sessions SET updated_at=?,discard_opens_at=? WHERE id=?').run(new Date(Date.now()-elapsed).toISOString(),new Date(Date.now()-elapsed+180000).toISOString(),session);
  timing(40000);await open();
  await page.waitForFunction(()=>document.querySelectorAll('.flip-scene-board .pcard:not(.back)').length===4);
  assert.equal((await page.$$('.flip-scene-board .pcard.back')).length,6);
  assert.equal((await page.$$('.flip-scene-win')).length,0,'no premature winner announcement');
  assert.equal((await page.$$('.flip-discard-hand')).length,0,'no next-hand discard during runout');
  assert.equal(await page.$eval('[aria-label="Seat 6 position"]',e=>e.textContent),'D','the player keeps the settled dealer through reload');
  assert.equal((await page.$$('.flip-scene-position')).length,1,'prepared next-hand positions remain hidden');
  assert.ok(!(await page.$eval('[aria-label="Flip Stage"]',e=>e.textContent)).includes('NEXT-HAND-SECRET'));
  timing(125000);await open();
  await page.waitForFunction(()=>document.querySelector('.flip-scene-win'));
  assert.equal((await page.$$('.flip-scene-board .pcard:not(.back)')).length,10);
  for(const winner of result.winners){
   const won=result.gains.filter(g=>g.id===winner.id).reduce((n,g)=>n+g.amount,0);
   if(won>0){const seat=field.findIndex(g=>g.user.id===winner.id);assert.equal(await page.$eval('.flip-scene-seat.place-'+seat+' .flip-scene-win',e=>e.textContent),'WIN +'+won.toLocaleString());}
  }
  assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(hero.user.id).play_chips,wallet);
  if(process.env.FLIP_SCREENSHOTS){
   await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
   await page.waitForSelector('.ls',{hidden:true});
   await page.screenshot({path:process.env.FLIP_SCREENSHOTS+'/'+width+'-showdown.png',fullPage:true});
  }
  await page.close();
 }
 assert.deepEqual(errors,[]);console.log('PASS: paid eight-player Flip, persisted nonzero hero seat, 24 cards, bonus, discard/reload and unchanged wallet at 320/390');
}finally{
 const child=browser?.process();
 try{await browser?.close();}finally{
  // Chrome helpers can inherit both output pipes after the browser itself exits.
  child?.stdout?.destroy();child?.stderr?.destroy();
  db.close();await srv.stop();
 }
}
