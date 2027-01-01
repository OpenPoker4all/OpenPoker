// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {startServer} from './test-helpers.js';

for (const [received,net,scoped] of [[1,1],[4,1],[4,4],[1,1,true]]) test((scoped ? 'single Club: ' : '') + 'a free request and optional verified $1 membership coexist with a $'+received+' receipt for '+net+' USDC on Polygon',async()=>{
  const link='11111111-1111-4111-8111-111111111111',paymentId='22222222-2222-4222-8222-222222222222';
  // Speed up the recovery poll in this child. Never contact a real merchant.
  // The socket heartbeat keeps its pace: at 100 ms it cuts off a test process that is briefly busy.
  const mock=`import {DatabaseSync} from 'node:sqlite';
  const timer = globalThis.setInterval;
  globalThis.setInterval = (fn,ms,...args) => timer(fn,ms===30000 && ${net}===4 && !String(fn).includes('isAlive') ? 100 : ms,...args);
  globalThis.fetch=async (url,init)=>{
    if(url.endsWith('/verify'))return Response.json({merchant:{id:'fixture',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});
    if(url.includes('/payment-links?id=${link}'))return Response.json({items:[{id:'${link}',mode:'live',active:true,linkType:'embed',prices:[{network:'bnb',currencyToken:'USDT',amount:'1.00',pricingMode:'fixed'},{network:'polygon',currencyToken:'USDC',amount:'1.00',pricingMode:'fixed'}]}]});
    if(url.endsWith('/payment-links')){
      if(init.method==='GET')return Response.json({items:[]});
      const data=JSON.parse(init.body);
      if(data.prices.length!==1||data.prices[0].currencyToken!=='USDC'||data.prices[0].network!=='polygon'||data.prices[0].amount!=='4.00')throw Error('wrong exchange quote');
      return Response.json({paymentLink:{...data,id:'33333333-3333-4333-8333-333333333333',mode:'live',active:true}});
    }
    const polling=url.endsWith('/payments?limit=100');
    if(!polling && !url.endsWith('/payments/${paymentId}')) throw Error('Unexpected URL');
    const db=new DatabaseSync(process.env.GGPOKER_DATA+'/ggpoker.db');const {reference}=db.prepare('select reference from club_entry_orders').get();db.close();
    const payment={id:'${paymentId}',paymentLinkId:'${net===4?'33333333-3333-4333-8333-333333333333':link}',customerReference:reference,status:'paid',test:false,network:'polygon',currencyToken:'USDC',amountBaseUnits:'${net}000100',amountReceivedBaseUnits:'${received}000000',transactionId:'fixture-tx',paidAt:new Date().toISOString(),recipientWallet:'fixture-wallet'};
    return Response.json(polling ? {items:[payment]} : {payment});
  }`;
  const s=await startServer({env:{GGPOKER_PAID_CLUB_ENTRY:scoped?'off':'on',GGPOKER_VERIFIED_CLUB_OWNER_ID:scoped?'2':'',GGPOKER_USAGE_BILLING:net===4?'enforce':'off',NODE_OPTIONS:'--import=data:text/javascript;base64,'+Buffer.from(mock).toString('base64'),NERVIXPAY_CLUB_MERCHANT_ID:'fixture',NERVIXPAY_CLUB_TOKEN:'fixture',DANGG_CLUB_ENTRY_PUBLISHER_ID:'creator',DANGG_FREE_CLUB_USDT_LINK:link,DANGG_VERIFIED_CLUB_LINKS:JSON.stringify({100:link})}});
  const db=new DatabaseSync(s.dataDir+'/ggpoker.db');let sock;
  db.exec('PRAGMA busy_timeout = 5000');
  try{
    db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
    INSERT INTO organizer_club_profiles VALUES(2,'Fixture club','',0,'','');
    INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at) VALUES('creator',1,'DansiDanutz','individual','fixture','approved','','');
    UPDATE tables SET private=1,owner_id=2 WHERE id='nlh-gold-01';`);
    assert.equal((await s.get('/api/organizers/2')).data.verifiedMembershipAvailable,false,'anonymous profiles never probe or advertise payment capability');
    db.prepare("UPDATE marketplace_publishers SET status='pending' WHERE id='creator'").run();
    const token=await s.login('DansiDanutz','ggpoker');sock=s.socket(token);await sock.opened;
    assert.equal((await s.get('/api/organizers/2',{token})).data.verifiedMembershipAvailable,false,'publisher approval gates advertising');
    db.prepare("UPDATE marketplace_publishers SET status='approved' WHERE id='creator'").run();
    assert.equal((await s.get('/api/organizers/2',{token})).data.verifiedMembershipAvailable,true);
    if (scoped) {
      assert.equal((await s.get('/api/organizers/2',{token})).data.optionalVerificationEnabled,true);
      db.exec(`INSERT INTO organizer_billing_memberships VALUES(3,'organizer',1,'2099-01-01');
        INSERT INTO organizer_club_profiles VALUES(3,'Other club','',0,'','');`);
      const other = await s.get('/api/organizers/3',{token});
      assert.equal(other.status,200);
      assert.equal(other.data.verifiedMembershipAvailable,false);
      assert.equal(other.data.optionalVerificationEnabled,undefined);
      for (const [id,body] of [[3,{membership:'verified'}],[2,{membership:'verified',tierId:'pass'}]]) {
        const denied = await s.post('/api/organizers/'+id+'/entry',{token,body});
        assert.equal(denied.status,409);
        assert.match(denied.data.error,/free to join/);
      }
      assert.equal((await s.get('/api/organizers/2',{token})).data.paidEntryEnabled,false);
    }
    // A Club with no saved profile is free as well, but its checkout refuses: the offer follows the checkout.
    db.prepare('DELETE FROM organizer_club_profiles WHERE owner_id=2').run();
    assert.equal((await s.get('/api/organizers/2',{token})).data.verifiedMembershipAvailable,false,'no offer that the checkout would refuse');
    assert.match((await s.post('/api/organizers/2/entry',{token,body:{membership:'verified'}})).data.error,/configure this club first/);
    db.prepare("INSERT INTO organizer_club_profiles VALUES(2,'Fixture club','',0,'','')").run();
    assert.equal((await s.get('/api/organizers/2',{token})).data.verifiedMembershipAvailable,true);
    const guest=(await s.post('/api/auth/guest',{body:{}})).data;
    assert.equal(guest.user.is_guest,true);
    assert.equal((await s.get('/api/organizers/2',{token:guest.token})).data.verifiedMembershipAvailable,false);
    assert.equal((await s.post('/api/organizers/2/entry',{token:guest.token,body:{membership:'verified'}})).status,403);
    const tableId='nlh-gold-01', join=()=>sock.send({type:'join_table',tableId,observe:true});
    join();assert.match((await sock.nextType('error')).error,/membership/i);
    const knock=await s.post('/api/organizers/2/knock',{token,body:{message:'Free request remains available'}});assert.equal(knock.status,200,JSON.stringify(knock.data));
    const paidOnly=await s.post('/api/organizers/2/entry',{token,body:{}});assert.equal(paidOnly.status,409,'zero-fee clubs require explicit verified membership opt-in');
    if(net===4) for(const checkoutCents of [0,99,401,10000000,'400']) assert.equal((await s.post('/api/organizers/2/entry',{token,body:{membership:'verified',checkoutCents}})).status,400);
    const entry=await s.post('/api/organizers/2/entry',{token,body:{membership:'verified',...(net===4?{checkoutCents:400}:{})}});assert.equal(entry.status,200,JSON.stringify(entry.data));
    assert.equal(entry.data.order.checkoutCents,net*100);assert.equal(entry.data.order.amountCents,100);assert.equal(new URL(entry.data.order.checkoutUrl).searchParams.get('prefer'),'polygon:USDC');
    const receiptPath='/api/club-entry/orders/'+entry.data.order.id;
    assert.equal((await s.get(receiptPath,{token:guest.token})).status,404);
    if(net===1)assert.equal((await s.get(receiptPath,{token})).data.order.status,'pending');
    if(net===4){
      const state=()=>db.prepare('SELECT status FROM club_entry_orders WHERE id=?').get(entry.data.order.id).status;
      for(let i=0;i<80 && state()==='pending';i++) await new Promise(resolve=>setTimeout(resolve,50));
      assert.equal(state(),'settled','server poll settles without a browser callback');
      assert.equal(db.prepare('SELECT remaining_cents FROM club_coupons').get().remaining_cents,300);
    }
    const verify=()=>s.post('/api/club-entry/orders/'+entry.data.order.id+'/verify',{token,body:{paymentId}});
    for(let i=0;i<2;i++){const r=await verify();assert.equal(r.status,200,JSON.stringify(r.data));}
    const receipt=await s.get(receiptPath,{token});
    assert.equal(receipt.status,200);
    const couponCode = db.prepare('SELECT code FROM club_coupons WHERE source_order=?').get(entry.data.order.id)?.code;
    assert.deepEqual(receipt.data.order,{organizerId:2,...(couponCode?{couponCode}:{}),id:entry.data.order.id,status:'settled',amountCents:100,couponCents:received===4?300:0,checkoutUrl:null});
    join();assert.equal((await sock.nextType('joined')).tableId,tableId);
    assert.deepEqual({...db.prepare('select creator_net_cents,platform_retained_cents,organizer_bonus_chips from club_entry_payments').get()},{creator_net_cents:16,platform_retained_cents:20,organizer_bonus_chips:0});
    assert.equal(db.prepare("select sum(amount) n from organizer_chip_journals where kind='club_entry_bonus'").get().n,null);
    assert.equal(db.prepare('select sum(amount_cents) n from organizer_fee_credit_movements').get().n,64);
    assert.equal(db.prepare("SELECT coalesce(sum(amount_cents),0) n FROM organizer_billing_ledger WHERE user_id=2 AND kind='house_credit'").get().n,net===4?20:0);
    const path='/api/club-entry/coupons';
    assert.equal((await s.get(path,{token:guest.token})).status,403);
    const list=()=>s.get(path,{token}).then(r=>r.data.coupons);
    const coupons=await list();
    assert.equal(coupons.length,received===4?1:0);
    if(received===4){
      const [{code,remainingCents}]=coupons;
      assert.equal(remainingCents,300);
      const body={code,organizerId:null,key:'apply',amountCents:300};
      assert.equal((await s.post(path,{token,body})).status,403);
      assert.equal((await s.get(path,{token})).data.walletEnabled,net===4);
      if(net!==4){
        assert.equal((await s.post(path,{token,body:{...body,target:'wallet'}})).status,409);
        assert.equal((await list())[0].remainingCents,300);
      }
      if(net===4){
        const wallet='/api/marketplace/billing/wallet';
        const before=(await s.get(wallet,{token})).data;
        const claim={...body,target:'wallet'};
        for(let i=0;i<2;i++)assert.equal((await s.post(path,{token,body:claim})).status,200);
        const after=(await s.get(wallet,{token})).data;
        assert.equal(after.balance_cents,before.balance_cents+300);
        assert.equal(after.entries[0].kind,'coupon_credit');
        assert.equal(after.entries[0].amount_cents,300);
        assert.equal((await list())[0].remainingCents,0);
        assert.equal((await s.post(path,{token,body:{...claim,key:'again'}})).status,409);
        assert.equal((await s.get(wallet+'?before='+after.entries[0].id,{token})).data.entries.length,before.entries.length);
        return;
      }
      db.exec("INSERT OR REPLACE INTO organizer_billing_memberships VALUES(1,'organizer',1,'2099-01-01')");
      for(let i=0;i<2;i++)assert.equal((await s.post(path,{token,body})).status,200);
      assert.equal((await list())[0].remainingCents,0);
      assert.equal(db.prepare('SELECT sum(amount_cents) n FROM organizer_fee_credit_movements WHERE user_id=1').get().n,300);
    }
  }finally{if(sock)await sock.close();db.close();await s.stop();}
});

test('the original paid-only club entry still accepts its verified Polygon USDC receipt',async()=>{
  const link='33333333-3333-4333-8333-333333333333',bnbLink='55555555-5555-4555-8555-555555555555',paymentId='44444444-4444-4444-8444-444444444444';
  const mock=`import {DatabaseSync} from 'node:sqlite';globalThis.fetch=async url=>{
    if(url.endsWith('/verify'))return Response.json({merchant:{id:'fixture',blocked:false},credential:{mode:'live',scopes:['integrations:verify','payment_links:read','payment_links:write','payments:read']}});
    const listed=(id,network,currencyToken,amount)=>Response.json({items:[{id,mode:'live',active:true,linkType:'embed',prices:[{network,currencyToken,amount,pricingMode:'fixed'}]}]});
    if(url.endsWith('/payment-links?id=${link}'))return listed('${link}','polygon','USDC','1.00');
    if(url.endsWith('/payment-links?id=${bnbLink}'))return listed('${bnbLink}','bnb','USDT','4.00');
    const db=new DatabaseSync(process.env.GGPOKER_DATA+'/ggpoker.db');const {reference}=db.prepare('select reference from club_entry_orders order by rowid desc limit 1').get();db.close();
    return Response.json({payment:{id:'${paymentId}',paymentLinkId:'${link}',customerReference:reference,status:'paid',test:false,network:'polygon',currencyToken:'USDC',amountBaseUnits:'1000000',amountReceivedBaseUnits:'1000000',transactionId:'paid-only-tx',paidAt:new Date().toISOString(),recipientWallet:'fixture-wallet'}});
  }`;
  const s=await startServer({env:{GGPOKER_PAID_CLUB_ENTRY:'on',NODE_OPTIONS:'--import=data:text/javascript;base64,'+Buffer.from(mock).toString('base64'),NERVIXPAY_CLUB_MERCHANT_ID:'fixture',NERVIXPAY_CLUB_TOKEN:'fixture',DANGG_CLUB_ENTRY_PUBLISHER_ID:'creator',DANGG_VERIFIED_CLUB_LINKS:JSON.stringify({100:link,300:'not-a-payment-id',400:bnbLink})}});
  const db=new DatabaseSync(s.dataDir+'/ggpoker.db');
  try{
    db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
      INSERT INTO organizer_club_profiles VALUES(2,'Paid fixture club','',100,'','');
      INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at) VALUES('creator',1,'DansiDanutz','individual','fixture','approved','','');`);
    const token=await s.login('DansiDanutz','ggpoker');
    // The page offers paid entry only while its checkout can open.
    const offered=async auth=>(await s.get('/api/organizers/2',{token:auth})).data.paidEntryAvailable;
    assert.equal(await offered(token),true);
    assert.equal(await offered(undefined),false,'anonymous profiles never probe payment capability');
    db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=200 WHERE owner_id=2').run();
    assert.equal(await offered(token),false,'this price has no payment link');
    assert.equal((await s.post('/api/organizers/2/entry',{token,body:{}})).status,503);
    db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=300 WHERE owner_id=2').run();
    assert.equal(await offered(token),false,'a setting that is not a payment link is no offer');
    assert.equal((await s.post('/api/organizers/2/entry',{token,body:{}})).status,503);
    db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=400 WHERE owner_id=2').run();
    assert.equal(await offered(token),false,'a link that cannot be paid in USDC on Polygon is no offer');
    assert.equal((await s.post('/api/organizers/2/entry',{token,body:{}})).status,503);
    db.prepare('UPDATE organizer_club_profiles SET entry_fee_cents=100 WHERE owner_id=2').run();
    db.prepare("UPDATE marketplace_publishers SET status='pending' WHERE id='creator'").run();
    assert.equal(await offered(token),false,'publisher approval gates the offer');
    db.prepare("UPDATE marketplace_publishers SET status='approved' WHERE id='creator'").run();
    const entry=await s.post('/api/organizers/2/entry',{token,body:{}});assert.equal(entry.status,200,JSON.stringify(entry.data));
    const verified=await s.post('/api/club-entry/orders/'+entry.data.order.id+'/verify',{token,body:{paymentId}});assert.equal(verified.status,200,JSON.stringify(verified.data));
    assert.equal(db.prepare('select expected_network from club_entry_orders where id=?').get(entry.data.order.id).expected_network,null,'legacy paid-only quotes remain asset-flexible');
  }finally{db.close();await s.stop();}
});

test('an approved self-renewing connection opens paid entry for any club price without configured links',async()=>{
  const merchant='11111111-1111-4111-8111-111111111111',link='33333333-3333-4333-8333-333333333333',paymentId='44444444-4444-4444-8444-444444444444';
  const mock=`import {DatabaseSync} from 'node:sqlite';import {appendFileSync} from 'node:fs';
  const scopes=['integrations:verify','payment_links:read','payment_links:write','payments:read'];let enrollment,made=null;
  const expiresAt=()=>new Date(Date.now()+7*86400000).toISOString();
  globalThis.fetch=async(url,init)=>{
    const body=init.body?JSON.parse(init.body):null;
    if(url.endsWith('/device/request')){enrollment=body;return Response.json({deviceCode:'device-secret-that-is-long-enough',userCode:'ABCD-EFGH',verificationUri:'https://nervixpay.live/integrations',expiresAt:new Date(Date.now()+600000).toISOString(),interval:5,mode:'live',scopes});}
    if(url.endsWith('/device/token'))return Response.json({ok:true,credentialId:enrollment.credentialId,merchantId:'${merchant}',mode:'live',scopes,expiresAt:expiresAt()});
    if(!init.headers.authorization.startsWith('Bearer nvp.'+enrollment?.credentialId+'.'))return Response.json({error:{code:'token_expired'}},{status:401});
    if(init.method==='DELETE')return Response.json({ok:true});
    if(url.endsWith('/verify'))return Response.json({merchant:{id:'${merchant}',onboardingCompleted:true,blocked:false},credential:{id:enrollment.credentialId,mode:'live',scopes,expiresAt:expiresAt()}});
    if(url.includes('/payment-links')){
      if(init.method==='POST'){appendFileSync(process.env.GGPOKER_DATA+'/links.txt',body.prices.map(p=>p.amount).join()+'\\n');made={...body,id:'${link}',mode:'live',active:true};return Response.json({paymentLink:made});}
      return Response.json({items:made?[made]:[]});
    }
    if(!url.endsWith('/payments/${paymentId}'))return Response.json({items:[]});
    const db=new DatabaseSync(process.env.GGPOKER_DATA+'/ggpoker.db');const {reference}=db.prepare('select reference from club_entry_orders order by rowid desc limit 1').get();db.close();
    return Response.json({payment:{id:'${paymentId}',paymentLinkId:'${link}',customerReference:reference,status:'paid',test:false,network:'bnb',currencyToken:'USDC',amountBaseUnits:'2250000000000000000',amountReceivedBaseUnits:'2250000000000000000',transactionId:'auto-tx',paidAt:new Date().toISOString(),recipientWallet:'fixture-wallet'}});
  }`;
  const s=await startServer({env:{GGPOKER_PAID_CLUB_ENTRY:'on',NODE_OPTIONS:'--import=data:text/javascript;base64,'+Buffer.from(mock).toString('base64'),NERVIXPAY_CONNECTION_KEY:Buffer.alloc(32,7).toString('base64'),NERVIXPAY_CLUB_MERCHANT_ID:merchant,NERVIXPAY_CLUB_TOKEN:'expired-environment-key',DANGG_CLUB_ENTRY_PUBLISHER_ID:'creator'}});
  const db=new DatabaseSync(s.dataDir+'/ggpoker.db');db.exec('PRAGMA busy_timeout = 5000');
  const created=()=>existsSync(s.dataDir+'/links.txt')?readFileSync(s.dataDir+'/links.txt','utf8').trim().split('\n'):[];
  try{
    const token=await s.login('DansiDanutz','ggpoker'),me=db.prepare("SELECT id FROM users WHERE login='DansiDanutz'").get()?.id??1;
    db.exec(`INSERT INTO organizer_billing_memberships VALUES(2,'organizer',1,'2099-01-01');
      INSERT INTO organizer_club_profiles VALUES(2,'Paid fixture club','',225,'','');
      INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at) VALUES('creator',${me},'DansiDanutz','individual','${merchant}','approved','','');`);
    const offered=async()=>(await s.get('/api/organizers/2',{token})).data.paidEntryAvailable;
    const enter=()=>s.post('/api/organizers/2/entry',{token,body:{}});
    assert.equal(await offered(),false,'an expired environment key opens nothing');
    assert.equal((await enter()).status,503);
    const account='/api/account/nervixpay';
    assert.equal((await s.post(account+'/connect',{token,body:{merchantId:merchant,mode:'live',renewable:true}})).data.status,'pending');
    db.exec('UPDATE nervixpay_user_connections SET next_poll_at=0');
    const connected=(await s.post(account+'/poll',{token,body:{}})).data;
    assert.equal(connected.status,'verified',JSON.stringify(connected));assert.equal(connected.automaticRenewal,true);
    assert.equal(await offered(),true);assert.deepEqual(created(),[],'viewing a club creates no link');
    db.prepare("INSERT INTO organizer_club_members(organizer_id,user_id,status,message,created_at,updated_at) VALUES(2,?,'rejected','','','')").run(me);
    assert.equal((await enter()).status,403);assert.deepEqual(created(),[],'a declined member creates no link');
    db.prepare('DELETE FROM organizer_club_members WHERE user_id=?').run(me);
    const entry=await enter();assert.equal(entry.status,200,JSON.stringify(entry.data));
    assert.equal(new URL(entry.data.order.checkoutUrl).pathname,'/l/'+link);assert.equal(entry.data.order.amountCents,225);
    assert.equal((await enter()).status,200);assert.deepEqual(created(),['2.25'],'the link is reused');
    const paid=await s.post('/api/club-entry/orders/'+db.prepare('SELECT id FROM club_entry_orders ORDER BY rowid DESC').get().id+'/verify',{token,body:{paymentId}});
    assert.equal(paid.status,200,JSON.stringify(paid.data));assert.equal(paid.data.membership.status,'approved');
  }finally{db.close();await s.stop();}
});
