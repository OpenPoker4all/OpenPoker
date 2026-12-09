import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createServer} from 'vite';
import react from '@vitejs/plugin-react';
import puppeteer from 'puppeteer-core';
const app=path.resolve(import.meta.dirname,'..'),root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'dangg-bounty-')));
fs.symlinkSync(path.join(app,'src'),path.join(root,'src'),'dir');fs.symlinkSync(path.join(app,'node_modules'),path.join(root,'node_modules'),'dir');
fs.writeFileSync(path.join(root,'index.html'),`<html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;background:radial-gradient(ellipse at center,#154b39,#071b18);font-family:system-ui;color:white"><button style="position:fixed;bottom:20px;left:20px" id="action">Table action</button><div id="root"></div><script type="module">import React from 'react';import {createRoot} from 'react-dom/client';import {BountyReveal} from '/src/components/BountyReveal.tsx';const awards=[{id:1,winnerNick:'Alex',bustedNick:'River King',amount:100,valueLabel:'100',unitLabel:'Play Money',mystery:true},{id:2,winnerNick:'Morgan',bustedNick:'Sky',amount:78,valueLabel:'78',unitLabel:'Play Money',mystery:true}];function App(){const[q,setQ]=React.useState(awards);const done=React.useCallback(()=>setQ(q=>q.slice(1)),[]);return q[0]?React.createElement(BountyReveal,{key:q[0].id,award:q[0],onDone:done}):React.createElement('p',null,'Reveals complete')}createRoot(document.getElementById('root')).render(React.createElement(App));</script></body></html>`);
const htmlPath=path.join(root,'index.html'),html=fs.readFileSync(htmlPath,'utf8');
const module=html.match(/<script type="module">([\s\S]*?)<\/script>/)[1];fs.writeFileSync(path.join(root,'fixture.js'),module);fs.writeFileSync(htmlPath,html.replace(/<script type="module">[\s\S]*?<\/script>/,'<script type="module" src="/fixture.js"></script>'));
const server=await createServer({configFile:false,root,plugins:[react()],server:{host:'127.0.0.1',port:0,fs:{allow:[root,app]}}});let browser;
const output=process.env.BOUNTY_SCREENSHOTS||path.join(os.tmpdir(),'dangg-bounty-reveal-screens');fs.mkdirSync(output,{recursive:true});
try{
 await server.listen();const address=server.httpServer.address();
 browser=await puppeteer.launch({headless:true,executablePath:process.env.CHROME_PATH||['/usr/bin/google-chrome','/usr/bin/chromium','/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find(p=>fs.existsSync(p)),args:['--no-sandbox']});
 for(const [width,reduced] of [[320,false],[390,false],[390,true]]){
  const page=await browser.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));await page.setViewport({width,height:844});if(reduced)await page.emulateMediaFeatures([{name:'prefers-reduced-motion',value:'reduce'}]);
  await page.goto(`http://127.0.0.1:${address.port}`);await page.waitForSelector('.bounty-reveal.revealed');await page.waitForFunction(()=>{const e=document.querySelector('.bounty-award');return e&&Number(getComputedStyle(e).opacity)>.98;});
  assert.equal(await page.$eval('.bounty-amount',e=>e.textContent),'+100');assert.equal(await page.$eval('.bounty-winner',e=>e.textContent),'Alex');
  assert.ok(await page.$eval('.bounty-reveal',e=>{const r=e.getBoundingClientRect();return r.x>=0&&r.right<=innerWidth;}),'reveal fits phone width');
  assert.ok(await page.$eval('#action',e=>{const r=e.getBoundingClientRect();return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e;}),'table action stays reachable');
  if(reduced)assert.equal(await page.$eval('.bounty-sparks',e=>getComputedStyle(e).display),'none');
  await page.waitForFunction(()=>Number(getComputedStyle(document.querySelector('.bounty-chest,.bounty-envelope')).opacity)<.05);
  await page.screenshot({path:path.join(output,`${width}${reduced?'-reduced':''}.png`)});
  await page.click('.bounty-dismiss');await page.waitForFunction(()=>document.querySelector('.bounty-winner')?.textContent==='Morgan');assert.equal(await page.$eval('.bounty-amount',e=>e.textContent),'+78');
  await page.waitForFunction(()=>document.body.textContent.includes('Reveals complete'),{timeout:6000});assert.deepEqual(errors,[]);await page.close();
 }
 console.log('PASS:320/390, exact awards, queued recipients, dismissal, auto completion, reduced motion, reachable table controls; '+output);
}finally{if(browser)await browser.close();await server.close();fs.rmSync(root,{recursive:true,force:true});}
