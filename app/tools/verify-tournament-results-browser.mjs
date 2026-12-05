import {registerSatelliteTarget} from '../server/satellite-target.js';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import puppeteer from 'puppeteer-core';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from '../server/test-helpers.js';
const srv=await startServer({env:{GGPOKER_TOURNEY_SCHEDULER_MS:'600000'}});let browser;const db=new DatabaseSync(srv.dataDir+'/ggpoker.db');
try{
 const guest=(await srv.post('/api/auth/guest',{body:{}})).data, other=(await srv.post('/api/auth/guest',{body:{}})).data;
 db.prepare("INSERT INTO tournaments(id,name,game,format,mode,buyin,fee,gtd,start_at,status,entrants,max_players,enabled,play_money) VALUES('results-cup','Results Cup','holdem','NLH','STANDARD',0,0,500,?,'completed',2,9,1,1)").run(new Date().toISOString());
 for(const [id,kind,amount,memo] of [[guest.user.id,'tourney_win',500,'Tournament win: Results Cup'],[other.user.id,'tourney_payout',0,'Results Cup — finished 2nd']])db.prepare('INSERT INTO transactions(user_id,kind,currency,amount,memo,tournament_id,balance_after) VALUES(?,?,?,?,?,?,0)').run(id,kind,'PLAY',amount,memo,'results-cup');
 db.prepare("INSERT INTO tournaments(id,name,game,format,mode,ticket,target_tournament_id,buyin,fee,gtd,start_at,status,entrants,max_players,enabled,play_money) VALUES('results-satellite','Results Satellite','holdem','NLH','SATELLITE','','results-target',0,0,0,?,'completed',2,9,1,1)").run(new Date().toISOString());
 db.prepare("INSERT INTO tournaments(id,name,game,format,mode,buyin,fee,gtd,start_at,status,entrants,max_players,enabled,play_money) VALUES('results-target','Target Major','holdem','NLH','STANDARD',0,0,0,?,'registering',0,9,1,1)").run(new Date(Date.now()+3600000).toISOString());
 for(const [id,kind,memo] of [[guest.user.id,'tourney_win','Satellite winner'],[other.user.id,'tourney_payout','Satellite — finished 2nd']])db.prepare('INSERT INTO transactions(user_id,kind,currency,amount,memo,tournament_id,balance_after) VALUES(?,?,?,0,?,?,0)').run(id,kind,'PLAY',memo,'results-satellite');
 db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(guest.user.id);
 db.prepare("INSERT INTO transactions(user_id,kind,currency,amount,balance_after,reference,tournament_id) VALUES(?,'satellite_win','TICKET',1,1,'satellite:ticket:results-satellite','results-satellite')").run(guest.user.id);
 assert.equal(registerSatelliteTarget(db,{userId:guest.user.id,sourceTournamentId:'results-satellite'}).status,'registered');
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
 for(const width of [320,390]){
  const page=await browser.newPage();await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);page.on('pageerror',e=>console.log('PAGE ERROR',e.message));await page.setViewport({width,height:844});
  await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},guest.token);
  await page.goto(srv.base+'/#/tournaments?id=results-cup');await page.waitForSelector('.tl-players tbody tr');
  assert.equal((await page.$$('.tl-players tbody tr')).length,2);
  const text=await page.$eval('.tl-players',e=>e.textContent);assert.ok(text.includes(guest.user.nick));assert.ok(text.includes(other.user.nick));
  assert.ok(await page.$('.tl-finished-award img'));assert.ok(await page.$('.tl-result-trophy'));
  assert.ok(await page.$eval('.tl-window',e=>e.scrollWidth<=e.clientWidth+1));
  
  await page.waitForFunction(()=>!document.querySelector('.ls')&&!document.querySelector('.ls-content[inert]'));await page.$eval('.tl-result-trophy',e=>e.scrollIntoView({block:'center'}));await page.waitForFunction(()=>{const b=document.querySelector('.tl-result-trophy'),r=b?.getBoundingClientRect();return r&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));});if(process.env.RESULTS_SCREENSHOTS){await page.$eval('.tl-window',e=>e.scrollTop=0);fs.mkdirSync(process.env.RESULTS_SCREENSHOTS,{recursive:true});await page.screenshot({path:process.env.RESULTS_SCREENSHOTS+'/'+width+'-results.png'});}await page.$eval('.tl-result-trophy',e=>e.scrollIntoView({block:'center'}));await page.click('.tl-result-trophy');await page.waitForSelector('[aria-label="Public member profile"]');
  await page.waitForFunction(()=>document.querySelector('[aria-label="Member achievements"]'));assert.ok((await page.$eval('[aria-label="Public member profile"]',e=>e.textContent)).includes(guest.user.nick));
  const profile=(await srv.get('/api/users/'+guest.user.id+'/profile',{token:guest.token})).data;assert.equal(profile.trophyCount,1);assert.ok(profile.tournamentWinsRank>=1);if(process.env.RESULTS_SCREENSHOTS)await page.screenshot({path:process.env.RESULTS_SCREENSHOTS+'/'+width+'-profile.png'});await page.goto(srv.base+'/#/tournaments?id=results-satellite');await page.waitForSelector('.tl-result-ticket');await page.waitForFunction(()=>!document.querySelector('.ls'));await page.$eval('.tl-result-ticket',e=>e.scrollIntoView({block:'center'}));await page.click('.tl-result-ticket');await page.waitForFunction(nick=>document.querySelector('.tl-window h2')?.textContent.includes('Target Major')&&document.querySelectorAll('.tl-players tbody tr').length===1&&document.querySelector('.tl-players')?.textContent.includes(nick),{},guest.user.nick);assert.ok((await page.$eval('.tl-players',e=>e.textContent)).includes(guest.user.nick));assert.equal((await srv.get('/api/tournaments/results-target')).data.players.filter(p=>p.id===guest.user.id).length,1);await page.close();
 }
 console.log('PASS completed standings, trophy profile navigation and mobile widths');
}catch(e){if(browser){for(const p of await browser.pages())console.log('DEBUG',await p.url(),await p.evaluate(()=>({body:document.body.innerText.slice(0,2000),ls:document.querySelector('.ls')?.outerHTML.slice(0,2000),inert:document.querySelector('.ls-content')?.inert})));}throw e;}finally{if(browser)await browser.close();db.close();await srv.stop();}
