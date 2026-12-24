// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { verifyClubEntryPayment, clubEntryCheckoutUrl, clubEntryConnections, createClubEntryProvider } from './club-entry-provider.js';
const order={id:'local-order',reference:'club-entry:opaque-reference',feeCents:100,paymentLinkId:'11111111-1111-4111-8111-111111111111'};
const paid={id:'22222222-2222-4222-8222-222222222222',status:'paid',test:false,customerReference:order.reference,paymentLinkId:order.paymentLinkId,network:'polygon',currencyToken:'USDC',amountBaseUnits:'1000007',amountReceivedBaseUnits:'1000007',transactionId:'0xreceipt',paidAt:'2026-11-18T00:00:00Z',recipientWallet:'0xmerchant'};
test('Club Entry verifies exact server quote, account binding and final stablecoin receipt',()=>{
  assert.equal(verifyClubEntryPayment(order,paid).amountBaseUnits,'1000007');
  for(const patch of [{status:'pending'},{test:true},{customerReference:'someone-else'},{paymentLinkId:'another-link'},{network:'ethereum'},{currencyToken:'ETH'},{amountReceivedBaseUnits:'999999'},{amountReceivedBaseUnits:'1020000'},{amountBaseUnits:'999999'},{transactionId:''},{paidAt:null}]) {
    assert.throws(()=>verifyClubEntryPayment(order,{...paid,...patch}),JSON.stringify(patch));
  }
  assert.equal(verifyClubEntryPayment(order,{...paid,network:'bnb',currencyToken:'USDT',amountBaseUnits:'1000000000000000007',amountReceivedBaseUnits:'1000000000000000007'}).network,'bnb');
});
test('checkout has only the fixed trusted provider origin and opaque reference',()=>{
  const url=new URL(clubEntryCheckoutUrl(order));
  assert.equal(url.origin,'https://nervixpay.live'); assert.equal(url.pathname,`/l/${order.paymentLinkId}`);
  assert.equal(url.searchParams.get('ref'),order.reference); assert.equal(url.searchParams.get('mode'),'card');assert.equal(url.searchParams.get('prefer'),'bnb:USDC');
  assert.throws(()=>clubEntryCheckoutUrl({...order,paymentLinkId:'../../evil'}));
});
test('optional free-club membership can prefer BNB USDT without changing paid-entry defaults',()=>{
  assert.equal(new URL(clubEntryCheckoutUrl(order,'bnb:USDT')).searchParams.get('prefer'),'bnb:USDT');
  assert.equal(new URL(clubEntryCheckoutUrl(order)).searchParams.get('prefer'),'bnb:USDC');
});
test('asset-bound optional membership rejects a valid USDC receipt',()=>{
  assert.throws(()=>verifyClubEntryPayment({...order,expectedNetwork:'bnb',expectedToken:'USDT'},paid));
  const usdt={...paid,network:'bnb',currencyToken:'USDT',amountBaseUnits:'1000000000000000000',amountReceivedBaseUnits:'1000000000000000000'};
  assert.equal(verifyClubEntryPayment({...order,expectedNetwork:'bnb',expectedToken:'USDT'},usdt).token,'USDT');
});
test('provider stays closed without credentials and refuses a different merchant or test token',async()=>{
  assert.equal(await createClubEntryProvider({}).ready(),false);
  for(const patch of [{merchant:{id:'wrong',blocked:false}},{merchant:{id:'merchant',blocked:true}},{credential:{mode:'test'}}]) {
    const provider=createClubEntryProvider({token:'test-only-token',merchantId:'merchant',fetchImpl:async()=>Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']},...patch})});
    assert.equal(await provider.ready(),false);
  }
});
test('provider reads a payment by bounded UUID and never follows redirects or accepts a browser paid flag',async()=>{
  const calls=[];
  const provider=createClubEntryProvider({token:'test-only-token',merchantId:'merchant',fetchImpl:async(url,init)=>{
    calls.push({url,init});return Response.json({payment:paid});
  }});
  assert.deepEqual(await provider.payment(paid.id),paid);
  assert.equal(calls[0].url,`https://nervixpay.live/api/v1/payments/${paid.id}`); assert.equal(calls[0].init.redirect,'error');
  await assert.rejects(()=>provider.payment('https://attacker.invalid'));
});

test('USDT membership availability requires the exact active live $1 BNB USDT link',async()=>{
 const base={id:order.paymentLinkId,mode:'live',active:true,linkType:'embed',prices:[{network:'bnb',currencyToken:'USDT',amount:'1.00',pricingMode:'fixed'}]};
 for(const [patch,expected] of [[{},true],[{active:false},false],[{prices:[{network:'bnb',currencyToken:'USDC',amount:'1.00',pricingMode:'fixed'}]},false],[{prices:[{network:'bnb',currencyToken:'USDT',amount:'2.00',pricingMode:'fixed'}]},false],[{prices:[...base.prices,{network:'polygon',currencyToken:'USDC',amount:'1.00',pricingMode:'fixed'}]},false]]){
  const provider=createClubEntryProvider({token:'fixture',merchantId:'merchant',fetchImpl:async url=>url.endsWith('/verify')?Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}}):Response.json({items:[{...base,...patch}]})});
  assert.equal(await provider.linkSupports(order.paymentLinkId,100,'bnb','USDT'),expected);
 }
});
test('capability checks are bounded and single-flight cached',async()=>{
 let reads=0,time=0;const link={id:order.paymentLinkId,mode:'live',active:true,linkType:'embed',prices:[{network:'bnb',currencyToken:'USDT',amount:'1.00',pricingMode:'fixed'}]};
 const provider=createClubEntryProvider({token:'fixture',merchantId:'merchant',now:()=>time,fetchImpl:async url=>{if(url.endsWith('/verify'))return Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});reads++;await new Promise(resolve=>setTimeout(resolve,5));return Response.json({items:[link]});}});
 assert.deepEqual(await Promise.all([provider.linkSupports(link.id,100,'bnb','USDT'),provider.linkSupports(link.id,100,'bnb','USDT')]),[true,true]);assert.equal(reads,1);
 assert.equal(await provider.linkSupports(link.id,100,'bnb','USDT'),true);assert.equal(reads,1);
 time=60001;assert.equal(await provider.linkSupports(link.id,100,'bnb','USDT'),true);assert.equal(reads,2);
});

test('checkout accepts the configured existing merchant without renaming it', async () => {
  for (const [id,name,expected] of [['dedicated','OpenPlayers',true],['dedicated','Fake or Real',true],['37b595c2-ae97-4ca0-9dcd-71452c8f4c3c','Fake or Real',true]]) {
    const provider = createClubEntryProvider({ token:'fixture', merchantId:id, fetchImpl:async()=>Response.json({merchant:{id,name,blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}}) });
    assert.equal(await provider.ready(),expected);
  }
});

test('BNB USDC uses 18 decimals and rejects unsupported assets, wrong precision and underpayment',()=>{
 const receipt={...paid,network:'bnb',currencyToken:'USDC',amountBaseUnits:'1000500000000000000',amountReceivedBaseUnits:'1000500000000000000'};
 assert.equal(verifyClubEntryPayment(order,receipt).token,'USDC');
 for(const patch of [{currencyToken:'BNB'},{network:'ethereum'},{amountBaseUnits:'1000500'},{amountReceivedBaseUnits:'1000500'},{amountReceivedBaseUnits:'999999999999999999'},{amountBaseUnits:'1010000000000000000'},{amountReceivedBaseUnits:'1010000000000000000'}])assert.throws(()=>verifyClubEntryPayment(order,{...receipt,...patch}));
});


test('new club-entry links offer BSC USDC first with one asset per network and reuse the saved link',async()=>{
 const db=new DatabaseSync(':memory:');let link,creates=0;
 const provider=createClubEntryProvider({token:'fixture',merchantId:'merchant',fetchImpl:async(url,init)=>{
  if(url.endsWith('/verify'))return Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});
  if(init.method==='POST'){creates++;link={...JSON.parse(init.body),id:order.paymentLinkId,mode:'live',active:true};return Response.json({paymentLink:link});}
  return Response.json({items:link?[link]:[]});
 }});
 assert.equal(await provider.linkForFee(db,100),order.paymentLinkId);
 assert.deepEqual(link.prices.map(p=>[p.network,p.currencyToken,p.amount]),[['bnb','USDC','1.00'],['polygon','USDC','1.00']]);
 assert.equal(await provider.linkForFee(db,100),order.paymentLinkId);assert.equal(creates,1);db.close();
});

test('legacy BSC USDT club-entry links remain reusable without creating another link',async()=>{
 const db=new DatabaseSync(':memory:');let creates=0;
 const link={id:order.paymentLinkId,mode:'live',active:true,linkType:'embed',itemName:'OpenPlayers Club Entry USD 1.00',prices:[{network:'polygon',currencyToken:'USDC',amount:'1.00',pricingMode:'fixed'},{network:'bnb',currencyToken:'USDT',amount:'1.00',pricingMode:'fixed'}]};
 const provider=createClubEntryProvider({token:'fixture',merchantId:'merchant',fetchImpl:async(url,init)=>{
  if(url.endsWith('/verify'))return Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});
  if(init.method==='POST')creates++;
  return Response.json({items:[link]});
 }});
 assert.equal(await provider.linkForFee(db,100),link.id);assert.equal(await provider.linkForFee(db,100),link.id);assert.equal(creates,0);db.close();
});

test('only Club overpayment verification accepts a larger live receipt, ignoring fractional cents',()=>{
  const larger = {...paid,amountReceivedBaseUnits:'4005500'};
  const options = {clubCoupons:true};
  assert.throws(()=>verifyClubEntryPayment(order,larger));
  assert.equal(verifyClubEntryPayment(order,larger,options).excessCents,300);
  assert.equal(verifyClubEntryPayment(order,paid,options).excessCents,0);
  for(const patch of [{status:'pending'},{test:true},{customerReference:'bad'},{amountBaseUnits:'4005500'},{amountReceivedBaseUnits:'999999'}])
    assert.throws(()=>verifyClubEntryPayment(order,{...larger,...patch},options));
});

test('exchange quotes require the bound asset, amount and reference before coupon issuance', () => {
  const exchange = {...order, expectedNetwork:'bnb', expectedToken:'USDT', checkoutCents:400};
  const receipt = {...paid, network:'bnb', currencyToken:'USDT', amountBaseUnits:'4000100000000000000', amountReceivedBaseUnits:'4000000000000000000'};
  const verify = patch => verifyClubEntryPayment(exchange, {...receipt,...patch}, {clubCoupons:true});
  assert.equal(verify({}).excessCents,300);
  assert.equal(verify({amountReceivedBaseUnits:receipt.amountBaseUnits}).excessCents,300);
  for (const patch of [{amountReceivedBaseUnits:'3999999999999999999'}, {amountBaseUnits:'1000100000000000000'}, {currencyToken:'USDC'}, {customerReference:'other'}, {status:'pending'}, {test:true}]) {
    assert.throws(() => verify(patch));
  }
  assert.throws(() => verifyClubEntryPayment(exchange,receipt));
});

const readyReply=()=>Response.json({merchant:{id:'merchant',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});
test('the owner connection is read on every use, so a renewed key is used and a removed one closes at once',async()=>{
  let current=[{token:'first',managed:true}];const used=[];
  const provider=createClubEntryProvider({merchantId:'merchant',resolveConnections:()=>current,fetchImpl:async(_url,init)=>{used.push(init.headers.authorization);return readyReply();}});
  assert.equal(await provider.ready(),true);
  current=[{token:'second',managed:true}];assert.equal(await provider.ready(),true);
  assert.deepEqual(used,['Bearer first','Bearer second']);
  current=[];assert.equal(await provider.ready(),false);assert.equal(provider.configured(),false);
});
test('a price is offered through an approved connection until its saved link stops working',async()=>{
  const db=new DatabaseSync(':memory:');let link,active=true,time=0,creates=0,managed=true;
  const provider=createClubEntryProvider({merchantId:'merchant',now:()=>time,resolveConnections:()=>[{token:'fixture',managed}],fetchImpl:async(url,init)=>{
    if(url.endsWith('/verify'))return readyReply();
    if(init.method==='POST'){creates++;link={...JSON.parse(init.body),id:order.paymentLinkId,mode:'live',active:true};return Response.json({paymentLink:link});}
    return Response.json({items:link?[{...link,active}]:[]});
  }});
  assert.equal(await provider.canLinkFee(db,100,2),true);assert.equal(creates,0,'looking at a club creates nothing');
  await provider.linkForFee(db,100);assert.equal(await provider.canLinkFee(db,100,2),true);
  active=false;time=60001;assert.equal(await provider.canLinkFee(db,100,2),false,'a link the merchant switched off');
  assert.equal(await provider.canLinkFee(db,110,2),false,'not a club price');
  managed=false;active=true;time=200000;assert.equal(await provider.canLinkFee(db,200,2),false,'an environment token needs explicit links');
  db.close();
});
test('club entry prefers the publisher owner connection and keeps the operator token as fallback',()=>{
  const db=new DatabaseSync(':memory:');
  db.exec("CREATE TABLE marketplace_publishers(id TEXT,owner_user_id INTEGER,status TEXT);INSERT INTO marketplace_publishers VALUES('creator',2,'approved')");
  let connection={merchantId:'merchant',token:'owner'};
  const connections={connectionFor:id=>(assert.equal(id,2),connection)};
  const read=()=>clubEntryConnections({db,connections,merchantId:'merchant',publisherId:'creator',token:'environment'});
  const environment={token:'environment',managed:false};
  assert.deepEqual(read(),[{token:'owner',managed:true},environment]);
  connection={merchantId:'another',token:'owner'};assert.deepEqual(read(),[environment]);
  connection=null;assert.deepEqual(read(),[environment],'expired, disconnected or banned');
  connection={merchantId:'merchant',token:'owner'};db.exec("UPDATE marketplace_publishers SET status='pending'");assert.deepEqual(read(),[environment]);
  db.close();
});
test('a revoked owner connection falls back to the operator token, which must also belong to the merchant',async()=>{
  let environmentMerchant='merchant';const posts=[];
  const make=()=>createClubEntryProvider({merchantId:'merchant',resolveConnections:()=>[{token:'owner',managed:true},{token:'environment',managed:false}],fetchImpl:async(url,init)=>{
    const bearer=init.headers.authorization;if(bearer==='Bearer owner')return Response.json({},{status:401});
    if(url.endsWith('/verify'))return Response.json({...await readyReply().json(),merchant:{id:environmentMerchant,blocked:false}});
    posts.push(bearer);return Response.json({items:[]});
  }});
  const provider=make();assert.equal(await provider.ready(),true);await provider.recentPayments();assert.deepEqual(posts,['Bearer environment']);
  environmentMerchant='someone-else';const wrong=make();assert.equal(await wrong.ready(),false);await assert.rejects(wrong.recentPayments());assert.equal(posts.length,1);
});
function linkFixture(reply){
  const db=new DatabaseSync(':memory:');const f={db,time:0,posts:[]};const links=[];
  f.provider=createClubEntryProvider({merchantId:'merchant',now:()=>f.time,resolveConnections:()=>[{token:'fixture',managed:true}],fetchImpl:async(url,init)=>{
    if(url.endsWith('/verify'))return readyReply();
    if(init.method!=='POST')return Response.json({items:links});
    const body=JSON.parse(init.body);f.posts.push(body.prices.map(p=>p.network).join());
    const refused=reply?.(body);if(refused)return Response.json({},{status:refused});
    const link={...body,id:order.paymentLinkId.slice(0,-3)+String(100+links.length),mode:'live',active:true};links.push(link);return Response.json({paymentLink:link});
  }});
  return f;
}
test('a refused link closes the offer for a while instead of failing every checkout',async t=>{
  t.mock.method(console,'error',()=>{});
  let refuse=403;const f=linkFixture(()=>refuse);
  assert.equal(await f.provider.canLinkFee(f.db,100,2),true);
  await assert.rejects(f.provider.linkForFee(f.db,100,false,2));await assert.rejects(f.provider.linkForFee(f.db,100,false,2));
  assert.equal(f.posts.length,1,'no repeated requests');assert.equal(await f.provider.canLinkFee(f.db,125,3),false);
  refuse=0;f.time=10*60000+1;assert.equal(await f.provider.canLinkFee(f.db,100,2),true);await f.provider.linkForFee(f.db,100,false,2);f.db.close();
});
test('a merchant without a Polygon wallet still gets a BNB link',async()=>{
  const f=linkFixture(body=>body.prices.length>1?400:0);await f.provider.linkForFee(f.db,100,false,2);
  assert.deepEqual(f.posts,['bnb,polygon','bnb']);assert.equal(await f.provider.canLinkFee(f.db,100,2),true);f.db.close();
});
test('one club cannot use up the merchant links by changing its price',async()=>{
  const f=linkFixture();
  for(const cents of [25,50,75,100,125])await f.provider.linkForFee(f.db,cents,false,2);
  assert.equal(await f.provider.canLinkFee(f.db,150,2),false);await assert.rejects(f.provider.linkForFee(f.db,150,false,2),/too many/);
  assert.equal(await f.provider.canLinkFee(f.db,50,2),true,'earlier prices stay open');assert.equal(await f.provider.canLinkFee(f.db,150,3),true,'other clubs are unaffected');
  f.time=31*86400000;assert.equal(await f.provider.canLinkFee(f.db,150,2),true);f.db.close();
});
test('quick price changes cannot pass the limit together, and a failed link gives its place back',async t=>{
  t.mock.method(console,'error',()=>{});
  const f=linkFixture(),prices=[25,50,75,100,125,150,175,200];
  const results=await Promise.allSettled(prices.map(cents=>f.provider.linkForFee(f.db,cents,false,2)));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,5);assert.equal(f.posts.length,5);f.db.close();
  let refuse=403;const g=linkFixture(()=>refuse);
  for(let i=0;i<6;i++){await assert.rejects(g.provider.linkForFee(g.db,100,false,2));g.time+=10*60000+1;}
  refuse=0;await g.provider.linkForFee(g.db,100,false,2);assert.equal(g.db.prepare('SELECT COUNT(*) n FROM club_entry_link_openings').get().n,1);g.db.close();
});
