import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import {writeFixture} from '../server/test-helpers.js';

const artifacts=path.resolve(process.env.ARTIFACTS_DIR||'artifacts/flip-results');
fs.mkdirSync(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() });let browser;
const request=async(route,token,body)=>{
  const r=await fetch(sandbox.api+route,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const value=await r.json();assert.ok(r.ok,JSON.stringify(value));return value;
};
try{
  const admin=await request('/api/auth/login',null,{login:'admin',password:sandbox.password});
  const event=await request('/api/admin/tournaments',admin.token,{preset:'play_flip_go',id:'completed-results-browser',name:'Completed Flip results',gtd:1000});
  const users=[];
  for(let i=0;i<3;i++)users.push(await request('/api/auth/register',null,{login:'resultbrowser'+i,nick:'Result Player '+(i+1),password:'disposable-results-password'}));
  // Synthetic browser-only history; real bot settlement is exercised by the live audits.
  const players=users.map((u,i)=>({id:u.user.id,nick:u.user.nick,seat:i,stack:i===0?3000:0,totalBet:1000,win:i===0?3000:0,inHand:true}));
  const meta={button:0,tableSeats:8,goBustGroup:0,goAwards:[500,300,200],blinds:{sb:100,bb:200,ante:25}};
  writeFixture(path.join(sandbox.directory,'data'),db=>{
    db.prepare("UPDATE tournaments SET status='completed',entrants=3 WHERE id=?").run(event.id);
    db.prepare("INSERT INTO hands(tournament_id,hand_no,table_id,table_name,game,players,board,pot,result,meta) VALUES(?,1,?,'Final Go','holdem',?,'',3000,'{}',?)").run(event.id,'tourney-'+event.id,JSON.stringify(players),JSON.stringify(meta));
    for(let i=0;i<users.length;i++){
      const amount=[500,300,200][i],id=users[i].user.id;
      const row=db.prepare('UPDATE users SET balance=balance+?*100 WHERE id=? RETURNING balance / 100 AS play_chips').get(amount,id);
      db.prepare('INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,tournament_id) VALUES(?,?,?,?,?,?,?)').run(id,i===0?'tourney_win':'tourney_payout','PLAY',amount,row.play_chips,'Synthetic browser result fixture',event.id);
    }
  });
  const detail=await request('/api/tournaments/'+event.id);
  assert.equal(detail.bubble,null,'All-paid Go results have no unpaid bubble');
  assert.deepEqual(detail.players.map(p=>[p.id,p.rank,p.payout]),users.map((u,i)=>[u.user.id,i+1,[500,300,200][i]]));
  const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||(fs.existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim()),headless:true,args:['--no-sandbox']});
  const errors=[];
  // A new phone guest opening a shared tournament returns to that event.
  const guestPage=await browser.newPage();
  await guestPage.setViewport({width:390,height:844});
  await guestPage.evaluateOnNewDocument(()=>localStorage.setItem('ggpoker.welcomeSeen','1'));
  await guestPage.goto(sandbox.url+'/#/tournaments?id='+event.id);
  await guestPage.waitForSelector('.ls',{hidden:true});
  await guestPage.click('.login2-splash-guest');
  await guestPage.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===3);
  assert.equal(await guestPage.evaluate(()=>location.hash),'#/tournaments?id='+event.id);
  await guestPage.screenshot({path:path.join(artifacts,'guest-deep-link-390.png'),fullPage:true});
  await guestPage.close();
  for(const width of [390,320,1280]){
    const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width,height:1000});
    await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);localStorage.setItem('ggpoker.welcomeSeen','1');sessionStorage.setItem('ggpoker.entered','1');},users[0].token);
    await page.goto(sandbox.url+'/#/tournaments?id='+event.id);await page.waitForSelector('.ls',{hidden:true});
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===3);
    const rows=await page.$$eval('.tl-players tbody tr',rs=>rs.map(r=>[r.cells[0].textContent,r.cells[2].textContent,r.cells[3].textContent]));
    assert.deepEqual(rows,users.map((u,i)=>[String(i+1),u.user.nick,String([500,300,200][i])]));
    assert.equal(await page.$eval('.tl-players th:last-child',e=>e.textContent),'Prize');
    assert.ok(!(await page.$eval('.tl-players',e=>e.textContent)).includes('$'));
    assert.ok(await page.$eval('.tl-window',e=>e.scrollWidth<=e.clientWidth+1));
    await page.$eval('.tl-players',e=>e.scrollIntoView({block:'center'}));
    await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
    await page.screenshot({path:path.join(artifacts,`completed-results-${width}.png`),fullPage:true});
    await page.type('.tl-search','Player 2');
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===1);
    assert.equal(await page.$eval('.tl-players tbody td',e=>e.textContent),'2','Search preserves the finishing rank');
    // The running-room read model has separate unit/live bot coverage. This
    // disposable HTTP fixture checks its active + eliminated mobile rendering.
    const running={...detail,tournament:{...detail.tournament,status:'running'},playersLeft:1,
      players:detail.players.map((p,i)=>i===0?{...p,finished:false,payout:undefined,stack:3000,table:1}:p)};
    await page.setRequestInterception(true);
    page.on('request',r=>new URL(r.url()).pathname==='/api/tournaments/'+event.id
      ? r.respond({status:200,contentType:'application/json',body:JSON.stringify(running)}) : r.continue());
    await page.reload();
    await page.waitForSelector('.ls',{hidden:true});
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===3);
    assert.deepEqual(await page.$$eval('.tl-players th',ths=>ths.map(t=>t.textContent)),['Rank','','Players','Chips (BB)','Prize']);
    const playing=await page.$$eval('.tl-players tbody tr',rs=>rs.map(r=>[r.cells[0].textContent,r.cells[3].textContent,r.cells[4].textContent]));
    assert.ok(playing[0][1].includes('3,000'));assert.equal(playing[0][2],'—');
    assert.deepEqual(playing.slice(1),[['2','—','300'],['3','—','200']]);
    assert.ok(await page.$eval('.tl-window',e=>e.scrollWidth<=e.clientWidth+1));
    await page.$eval('.tl-players',e=>e.scrollIntoView({block:'center'}));
    await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
    await page.screenshot({path:path.join(artifacts,`running-results-${width}.png`),fullPage:true});
    await page.type('.tl-search','Player 2');
    await page.waitForFunction(()=>document.querySelectorAll('.tl-players tbody tr').length===1);
    assert.equal(await page.$eval('.tl-players tbody td',e=>e.textContent),'2');
    await page.close();
  }
  assert.deepEqual(errors,[]);console.log(JSON.stringify({ok:true,widths:[390,320,1280],ranks:[1,2,3],actualCredits:[500,300,200],runningChipsAndPrizes:true,searchPreservesRank:true}));
}finally{await browser?.close();await sandbox.close();}
