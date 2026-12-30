// Disposable local data only; no payment provider calls or real balances.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
import { writeFixture } from '../server/test-helpers.js';
const artifacts=path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/organizer-workspace');
await mkdir(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() });let browser;
const dataDir=path.join(sandbox.directory,'data');
const checks=[];
const request=async (route,token,body)=>{const r=await fetch(sandbox.api+route,{method:body===undefined?'GET':'POST',headers:{'content-type':'application/json',...(token?{authorization:`Bearer ${token}`}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});const data=await r.json();assert.ok(r.ok,JSON.stringify(data));return data;};
try {
 const owner=await request('/api/auth/register',null,{login:`orgowner${Date.now()}`,nick:'Workspace owner',password:'disposable-workspace-test'});
 const member=await request('/api/auth/register',null,{login:`orgmember${Date.now()}`,nick:'Future member',password:'disposable-workspace-test'});
 const before=await request('/api/marketplace/billing/me',owner.token);
 const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH||(existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim()),headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
 const page=await browser.newPage();const errors=[];const financialRequests=[];
 let walletTotalsFixture=null;
 await page.setRequestInterception(true);
 page.on('request',request=>{
  const pathname=new URL(request.url()).pathname;
  const key=pathname==='/api/marketplace/chips/me'?'cashChips':pathname==='/api/marketplace/diamonds/me'?'diamonds':null;
  if(walletTotalsFixture && key && request.method()==='GET')return request.respond({status:200,contentType:'application/json',body:JSON.stringify({balances:[{organizer_id:1,balance:walletTotalsFixture[key]}]})});
  return request.continue();
 });
 page.on('pageerror',e=>errors.push(e.message));
 page.on('request',r=>{if(r.method()==='POST'&&/billing|chips|checkout/.test(r.url()))financialRequests.push(r.url());});
 await page.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);sessionStorage.setItem('ggpoker.entered','1');localStorage.setItem('ggpoker.welcomeSeen','1');},owner.token);
 await page.setViewport({width:1280,height:950});
 await page.goto(sandbox.url+'/#/organiser');await page.waitForSelector('.ls-content:not([inert])');await page.waitForSelector('.ls',{hidden:true});
 const backdrop=await page.$eval('.platform-workspace',e=>[getComputedStyle(e).backgroundColor,getComputedStyle(e).backgroundImage]);
 assert.deepEqual(backdrop,['rgb(0, 0, 0)','none'],'Organizer canvas must stay black');
 const tabs=['club-overview','how-it-works','transfers','nervixpay','management','my-tables','my-casino'];
 assert.equal(await page.$$eval('.ow-tabs a',ns=>ns.length),7);
 const select=async tab=>{await page.locator(`.ow-tabs a[href="#/organiser?tab=${tab}"]`).click();await page.waitForFunction(tab=>document.querySelector('.ow-tabs a[aria-current]')?.getAttribute('href')===`#/organiser?tab=${tab}`,{},tab);await new Promise(r=>setTimeout(r,180));};
 for(const width of [1280,390,320]) {
  await page.setViewport({width,height:950});
  // The app switches to its phone layout after the resize, so measure once that has had time to happen.
  const destinationsFit = await page.waitForFunction(() => { const nav = document.querySelector('.ow-tabs');
    return Boolean(nav) && nav.scrollWidth <= nav.clientWidth + 1 &&
      [...nav.querySelectorAll('a')].every(link => link.getBoundingClientRect().height >= 44); }, { timeout: 3000 }).then(() => true, () => false);
  assert.ok(destinationsFit, `All Organizer destinations must fit without horizontal scrolling and have 44px touch targets at ${width}px`);
  for(const tab of tabs) {
   await select(tab);
   await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${tab} must fit ${width}px`);
   if(tab==='management')assert.equal(await page.$eval('section[aria-label="Organizer credits and services"]',n=>n.textContent.includes('Inactive')),true);
   if(tab==='nervixpay')await page.waitForFunction(()=>document.querySelector('section[aria-label="Organizer credits and services"]')?.textContent.includes('not configured'));
   await page.screenshot({path:path.join(artifacts,`${tab}-${width}.png`),fullPage:true});
   checks.push(`${tab} at ${width}px`);
  }
 }
 // Account redesign stays on the same disposable user and must never initiate billing.
 for (const width of [1280,390,320]) {
  await page.setViewport({width,height:950});
  for (const [route,selector,name] of [['/my-page?tab=overview','.mpp','profile'],['/my-page?tab=wallet','.wallet','wallet'],['/my-page?tab=transactions','.txp','transactions'],['/organizers','.org-page','clubs'],['/contributor','.contributor-workspace','contributor'],['/marketplace','.marketplace','marketplace']]) {
   if(name==='wallet')walletTotalsFixture={cashChips:111,diamonds:222};
   await page.goto(sandbox.url+'/#'+route);
   await page.waitForSelector(selector);
   await page.waitForSelector('.ls',{hidden:true});
   await page.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),`${name} must fit ${width}px`);
   if(name==='wallet') {
    assert.equal(await page.$eval('.wallet h2',n=>n.textContent),'My wallet');
    await page.waitForFunction(()=>document.querySelectorAll('.wallet-card b')[1]?.textContent==='111' && document.querySelectorAll('.wallet-card b')[2]?.textContent==='222');
    walletTotalsFixture={cashChips:333,diamonds:444};
    await page.click('.wallet-refresh');
    await page.waitForFunction(()=>document.querySelectorAll('.wallet-card b')[1]?.textContent==='333' && document.querySelectorAll('.wallet-card b')[2]?.textContent==='444',{timeout:5000});
    assert.equal(await page.$eval('.wallet-refresh',n=>n.disabled),false,'Refresh finishes only after all wallet totals load');
    const labels=await page.$$eval('.wallet-label',ns=>ns.map(n=>n.textContent));
    for(const label of ['Play Money','Cash Chips','Diamonds'])assert.ok(labels.some(text=>text.startsWith(label)));
    assert.ok(await page.$eval('.wallet-cards',n=>!n.textContent.includes('Poker Dollar') && !n.textContent.includes('P$')));
    assert.ok(await page.$$eval('.wallet button',ns=>ns.every(n=>n.getBoundingClientRect().height>=44)),'Wallet controls meet mobile touch size');
   }
   if(name==='profile') {
    assert.equal(await page.$eval('#mpp-nick',n=>n.value),'Workspace owner');
    assert.ok(await page.evaluate(()=>document.querySelector('.mpp-head').getBoundingClientRect().top<document.querySelector('.mpp .profile-role-guide').getBoundingClientRect().top),'Identity editing precedes membership guide');
   }
   await page.screenshot({path:path.join(artifacts,`${name}-${width}.png`),fullPage:true});
   checks.push(`${name} at ${width}px`);
   if(name==='wallet')walletTotalsFixture=null;
  }
 }
 await page.goto(sandbox.url+'/#/organiser');await page.waitForSelector('.ow-tabs');
 await select('transfers');
 const draft='section[aria-label="Organizer Cash Chips"] ::-p-xpath(.//label[starts-with(normalize-space(.),"User ID")]/input)';
 await page.waitForSelector(draft);
 assert.equal(await page.$('input[aria-label="Cash Chips for buyback"]'),null,'New cash-outs stay closed by default');
 await page.type(draft,'1');
 await select('how-it-works');await select('transfers');assert.equal(await page.$eval(draft,n=>n.value),'1','Tab switching preserves transfer drafts');
 await page.reload();await page.waitForSelector('.ls',{hidden:true});await page.waitForSelector('.ow-tabs a[aria-current]');assert.equal(await page.$eval('.ow-tabs a[aria-current]',n=>n.textContent),'Transfers');
 // Activate only the disposable membership fixture to exercise the real club APIs.
 writeFixture(dataDir,db=>{db.prepare("INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?,'organizer',1,?) ON CONFLICT(user_id,role) DO UPDATE SET active=1,expires_at=excluded.expires_at").run(owner.user.id,new Date(Date.now()+86400000).toISOString());});
 await select('my-casino');await page.waitForSelector('.ow-profile-form input');
 const set=async (selector,value)=>page.$eval(selector,(el,value)=>{Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));},value);
 await set('.ow-profile-form input','Emerald test club');await set('.ow-profile-form textarea','Friendly evening poker.');await set('.ow-profile-form input[type="number"]','0');
 await page.click('.ow-profile-form button');await page.waitForFunction(()=>document.querySelector('[aria-label="My Casino club settings"]')?.textContent.includes('has been saved'));
 const club=await request(`/api/organizers/${owner.user.id}`,owner.token);assert.equal(club.name,'Emerald test club');assert.equal(club.entryFeeCents,0);
 await request(`/api/organizers/${owner.user.id}/knock`,member.token,{message:'Please let me join.'});
 const clubSettings = 'section[aria-label="My Casino club settings"]';
 const refreshClub = clubSettings + ' .ow-section-top button';
 assert.equal(await page.$eval(refreshClub, button => button.textContent.trim()), 'Refresh club');
 await page.locator(refreshClub).click();
 const members = clubSettings + ' .ow-members';
 await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('Future member'), {}, members);
 const approve = members + ' button';
 await page.$eval(approve, button => button.scrollIntoView({block:'center', behavior:'instant'}));
 assert.ok(await page.$eval(approve, button => {
   const r=button.getBoundingClientRect();
   return button.textContent==='Approve' && document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===button;
 }), 'The approval control must be visible and reachable');
 await page.screenshot({path:path.join(artifacts,'member-request.png')});
 page.on('dialog',d=>d.accept());
 await page.click(approve);
 await page.waitForFunction(selector => document.querySelector(selector)?.textContent.includes('approved'), {}, members);
 assert.equal((await request(`/api/organizers/${owner.user.id}`,member.token)).membershipStatus,'approved');
 writeFixture(dataDir,fixture=>{
  const product=fixture.prepare("SELECT id,name FROM marketplace_products WHERE status='available' LIMIT 1").get();
  assert.ok(product);
  fixture.prepare("INSERT INTO marketplace_entitlements(product_id,user_id,status,created_at,updated_at) VALUES(?,?,'active',datetime('now'),datetime('now'))").run(product.id,owner.user.id);
  fixture.prepare("INSERT INTO marketplace_publishers VALUES('demo-publisher',?,'Demo studio','company','demo','approved','','2026-01-01','2026-01-01')").run(member.user.id);
  for(const [status,cents] of [['paid',1200],['awaiting_payment',350],['refunded',500]])fixture.prepare("INSERT INTO marketplace_orders VALUES(?,?,?,'demo-publisher',?,'demo',?,'USD','one_time',2000,?,?,'2027-01-01','2026-01-01','2026-01-01')").run('order-'+status,owner.user.id,product.id,status,cents,cents/5,status);
 });
 await select('club-overview');await page.waitForFunction(()=>document.querySelector('[data-state=paid] .club-total')?.textContent==='$12.00');
 await page.waitForSelector('.ow-site h2');
 assert.equal(await page.$eval('.ow-site h2', e=>e.textContent),'Emerald test club');
 await page.$eval('.ow-tabs', e=>e.scrollIntoView({block:'start',behavior:'instant'}));
 await page.screenshot({path:path.join(artifacts,'active-club.png')});
 assert.equal(await page.$eval('[data-state=awaiting_payment] .club-total',el=>el.textContent),'$3.50');
 for(const width of [1280,390]){await page.setViewport({width,height:950});await page.waitForFunction(()=>document.querySelector('[data-state=paid] .club-total')?.textContent==='$12.00');await page.$eval('.club-payments',e=>e.scrollIntoView({block:'center',behavior:'instant'}));await page.screenshot({path:path.join(artifacts,`owner-populated-${width}.png`)});}
 await select('my-casino');
 const memberPage=await browser.newPage();
 await memberPage.evaluateOnNewDocument(token=>{localStorage.setItem('ggpoker.token',token);sessionStorage.setItem('ggpoker.entered','1');localStorage.setItem('ggpoker.welcomeSeen','1');},member.token);
 for(const width of [1280,390]){
   await memberPage.setViewport({width,height:950});await memberPage.goto(sandbox.url+`/#/organizers?club=${owner.user.id}`);
   await memberPage.waitForFunction(()=>document.querySelector('.org-modal .club-games')?.textContent.includes('No tournaments available right now.'));
   for (const selector of ['.club-games', '.funding-panel']) {
     assert.equal(await memberPage.$$eval('.org-modal ' + selector, nodes => nodes.length), 1, `One ${selector} per member at ${width}px`);
   }
   const games = await memberPage.$eval('.club-games', el=>el.textContent);
   for(const label of ['Cash tables','Spin & Go','Tournaments']) assert.ok(games.includes(label));
   assert.ok(!games.includes('Manager'));
   await memberPage.waitForSelector('.ls',{hidden:true});
   await memberPage.waitForFunction(()=>!document.documentElement.matches(':active-view-transition'));
   await memberPage.waitForFunction(()=>{
     const games=document.querySelector('.org-modal .club-games');
     return games && getComputedStyle(games).backgroundColor==='rgb(0, 0, 0)';
   },{timeout:10000});
   assert.equal(await memberPage.$('.club-payments'),null);
   await memberPage.$eval('.org-modal .club-shelf',e=>e.scrollIntoView({block:'center'}));
   await memberPage.screenshot({path:path.join(artifacts,`approved-member-${width}.png`)});
 }
 await memberPage.close();checks.push('Approved member sees active plugin, not owner payment history');
 await page.click(`a[href="#/organizers?club=${owner.user.id}"]`);await page.waitForFunction(()=>document.querySelector('.org-modal')?.textContent.includes('Emerald test club')||document.querySelector('[role="dialog"]')?.textContent.includes('Emerald test club'));
 for (const width of [1280,390,320]) {
  await page.setViewport({width,height:950});
  await page.goto(sandbox.url+`/#/organizers?club=${owner.user.id}`);
  await page.waitForSelector('.org-modal');
  await page.waitForSelector('.ls',{hidden:true});
  assert.ok(await page.$eval('.org-modal',n=>n.scrollWidth<=n.clientWidth+1),'Club dialog content fits without clipping');
  await page.waitForFunction(() => {
    const rect = document.querySelector('.org-close')?.getBoundingClientRect();
    return rect && rect.width >= 44 && rect.height >= 44;
  }, { timeout: 1500 }).catch(async error => {
    const size = await page.$eval('.org-close', n => n.getBoundingClientRect().toJSON());
    throw new Error(`Club close target at ${width}px: ${size.width} × ${size.height}; expected at least 44 × 44`, { cause: error });
  });
  await page.screenshot({path:path.join(artifacts,`club-dialog-${width}.png`),fullPage:true});
  checks.push(`Club dialog at ${width}px`);
 }
 checks.push('Profile saved, member approved and shared club link opens the correct club');
 assert.deepEqual(financialRequests,[],'Browsing, saving profile and approving entry must not debit credits');
 const after=await request('/api/marketplace/billing/me',owner.token);assert.equal(after.balance_cents,before.balance_cents);assert.deepEqual(after.ledger,before.ledger);
 const guest=await browser.newPage();await guest.evaluateOnNewDocument(()=>{localStorage.removeItem('ggpoker.token');localStorage.setItem('ggpoker.guest','1');sessionStorage.setItem('ggpoker.entered','1');localStorage.setItem('ggpoker.welcomeSeen','1');});await guest.goto(sandbox.url+'/#/organiser');await guest.waitForFunction(()=>document.body.textContent.includes('Sign in to open this workspace'));assert.equal(await guest.$('.ow-workspace'),null);
 assert.deepEqual(errors,[]);await writeFile(path.join(artifacts,'results.json'),JSON.stringify({checks,errors,financialRequests},null,2));console.log(JSON.stringify({ok:true,checks:checks.length,artifacts}));
}finally{await browser?.close();await sandbox.close();}
