#!/usr/bin/env node
// Disposable local UI checks. GitHub requests are mocked; no visitor account is authorized.
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { startSandbox, stopOnSignals } from './contributor-sandbox.mjs';
assert.equal(process.argv.length, 2);
const artifacts=path.resolve(process.env.ARTIFACTS_DIR || 'artifacts/startup-star');
await mkdir(artifacts,{recursive:true});
const sandbox=await startSandbox({ signal: stopOnSignals() }); let browser;
const errors=[]; const results=[];
try {
  const mac='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  const executablePath=process.env.CHROME_PATH || (existsSync(mac)?mac:execFileSync('which',['google-chrome'],{encoding:'utf8'}).trim());
  browser=await puppeteer.launch({executablePath,headless:true,args:['--no-sandbox']});
  for (const width of [390,320]) {
    // A fresh browser with a restored account sees the configured poster once. Keep its session out of the first-visit checks.
    const returning = await browser.createBrowserContext();
    const guest = await (await fetch(sandbox.api + '/api/auth/guest', {method:'POST', headers:{'content-type':'application/json'}, body:'{}'})).json();
    let page = await returning.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.evaluateOnNewDocument(token => localStorage.setItem('ggpoker.token', token), guest.token);
    await page.setViewport({width,height:width===390 ? 760 : 568});
    await page.evaluateOnNewDocument(()=>{
      document.addEventListener('load',event=>{if(event.target instanceof HTMLImageElement && event.target.matches('.ls-card')) window.__introLoadedAt=performance.now();},true);
      const observer=new MutationObserver(()=>{
        if(document.querySelector('.ls--leaving')) {window.__introLeavingAt=performance.now();observer.disconnect();}
      });
      observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['class']});
    });
    if(width===320) await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await page.goto(sandbox.url);
    // Dan's card fills a phone screen edge to edge (src/components/splash/LoadingScreen.tsx, pickCard).
    await page.waitForFunction(()=>document.querySelector('.ls-card')?.complete && document.querySelector('.ls-card')?.naturalWidth>0,{timeout:15000});
    const fillsScreen=()=>page.$eval('.ls-card',n=>{const r=n.getBoundingClientRect();return {fit:getComputedStyle(n).objectFit,whole:n.classList.contains('ls-card--whole'),left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:innerWidth,height:innerHeight};});
    const cardBox=await fillsScreen();
    assert.equal(cardBox.fit,'cover',`A phone gets the full-screen card: ${JSON.stringify(cardBox)}`);
    assert.equal(cardBox.whole,false);
    const coversViewport=b=>Math.abs(b.left)<=1&&Math.abs(b.top)<=1&&Math.abs(b.right-b.width)<=1&&Math.abs(b.bottom-b.height)<=1;
    assert.ok(coversViewport(cardBox),`The card must cover the whole screen: ${JSON.stringify(cardBox)}`);
    if(width===390) for(const viewport of [{width:320,height:568},{width:430,height:932},{width:844,height:390}]) {
      await page.setViewport(viewport);
      const box=await fillsScreen();
      assert.ok(coversViewport(box),`The card must follow a resize to ${viewport.width}x${viewport.height}: ${JSON.stringify(box)}`);
      await page.screenshot({path:path.join(artifacts,`intro-${viewport.width}x${viewport.height}.png`)});
    }
    await page.setViewport({width,height:844});

    assert.ok(await page.$('.ls-content[inert]'));
    await page.screenshot({path:path.join(artifacts,`intro-${width}.png`)});
    if (width === 390) {
      await page.setViewport({width:844,height:390});
      await page.waitForFunction(() => {
        const r=document.querySelector('.ls-card').getBoundingClientRect();
        return r.top>=-1 && r.left>=-1 && r.bottom<=innerHeight+1 && r.right<=innerWidth+1;
      });
      await page.screenshot({path:path.join(artifacts,'intro-landscape.png')});
      await page.setViewport({width:390,height:760});
    }
    await page.waitForSelector('.ls--leaving');
    const readingMs=await page.evaluate(()=>window.__introLeavingAt-window.__introLoadedAt);
    assert.ok(readingMs>=3200,`Poster was only readable for ${readingMs}ms`);
    // The card leaves with a plain fade: no particle layer over it.
    assert.equal(await page.$('.ls-particles'),null);
    await page.waitForSelector('.ls',{hidden:true});
    // A new tab has no sessionStorage. Check the real transition, including reduced motion.
    const next = await returning.newPage();
    await next.setViewport({width,height:760});
    await next.evaluateOnNewDocument(() => {
      new MutationObserver(() => {
        if (document.querySelector('.ls-card')) window.sawRepeatCard = true;
      }).observe(document, { subtree: true, childList: true });
    });
    await next.goto(sandbox.url);
    await next.waitForSelector('.ls', { hidden:true });
    assert.equal(await next.evaluate(() => Boolean(window.sawRepeatCard)), false, 'a new tab must not replay the intro');
    assert.equal(await next.$('.ls-content[inert]'), null);
    await returning.close();
    page = await browser.newPage();
    page.on('pageerror',e=>errors.push(e.message));
    await page.setViewport({width,height:width===390 ? 760 : 568});
    if(width===320) await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
    await page.goto(sandbox.url);
    await page.waitForSelector('#login-id,.login2-splash-login',{visible:true});
    assert.equal(await page.$('.ls'), null, 'first visit goes directly to the entry choices');
    assert.equal(await page.$('.ls-content[inert]'),null);
    assert.ok(await page.$('.login2-splash-app'));
    const installMotion=await page.$eval('.login2-splash-app',n=>({card:getComputedStyle(n).animationName,border:getComputedStyle(n,'::before').animationName,icon:getComputedStyle(n.querySelector('svg')).animationName,title:getComputedStyle(n.querySelector('b')).animationName}));
    assert.equal(installMotion.card,'none','The card must stay static to prevent Android flicker');
    assert.equal(installMotion.title,'none','The title must stay static to prevent Android flicker');
    assert.ok([installMotion.border,installMotion.icon].every(name=>width===320?name==='none':name!=='none'));
    await page.screenshot({path:path.join(artifacts,`login-${width}.png`)});
    await page.click('.creator-credit-btn'); await page.waitForSelector('.cn-star-button');
    assert.equal(await page.$eval('.cn-star-button',n=>getComputedStyle(n).backgroundColor),'rgb(255, 213, 74)');
    await page.click('.cn-star-button'); await page.waitForSelector('.cn-star-no');
    assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'No thanks');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.waitForFunction(()=>document.querySelector('.cn-card').getAnimations().every(animation=>animation.playState==='finished'));
    await page.screenshot({path:path.join(artifacts,`consent-${width}.png`)});
    let starts=0; let mode='error'; let held;
    await page.setRequestInterception(true);
    page.on('request',req=>{
      if(req.url().includes('/api/github-star/start')) {
        starts++; assert.deepEqual(JSON.parse(req.postData()),{consent:true});
        if(mode==='hold') {held=req;return;}
        void req.respond({status:mode==='success'?200:503,contentType:'application/json',body:JSON.stringify(mode==='success'?{url:sandbox.url+'/#github-consent-test'}:{error:'GitHub authorization is not available yet.'})});
      } else if(new URL(req.url()).hostname==='github.com') {void req.abort(); throw new Error('No real GitHub navigation is allowed in this test');}
      else void req.continue();
    });
    await page.click('.cn-star-no'); assert.equal(starts,0);
    await page.click('.cn-star-button'); await page.keyboard.press('Escape'); assert.equal(starts,0);
    await page.click('.cn-star-button'); await page.click('.cn-star-yes');
    await page.waitForSelector('[role="alert"]'); assert.match(await page.$eval('[role="alert"]',n=>n.textContent),/not available/);
    assert.equal(await page.$eval('.cn-star-yes',n=>n.disabled),false);
    mode='hold'; await page.click('.cn-star-yes');
    while(!held) await new Promise(resolve=>setTimeout(resolve,10));
    await page.click('.cn-star-no');
    await held.respond({status:200,contentType:'application/json',body:JSON.stringify({url:sandbox.url+'/#must-not-navigate'})}).catch(()=>{});
    await page.waitForSelector('.cn-star-button');
    assert.ok(!page.url().includes('must-not-navigate'));
    mode='success'; await page.click('.cn-star-button'); await page.click('.cn-star-yes');
    await page.waitForFunction(()=>location.hash==='#github-consent-test');
    results.push({width,readingMs:Math.round(readingMs),reducedMotion:width===320,consent:'yes/no/error/cancel passed'});
    await page.close();
  }
  assert.deepEqual(errors,[]);
  await writeFile(path.join(artifacts,'results.json'),JSON.stringify({ok:true,results,page_errors:errors},null,2));
  console.log(JSON.stringify({ok:true,results,artifacts},null,2));
} finally {await browser?.close();await sandbox.close();}
