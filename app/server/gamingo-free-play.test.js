// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {createGamingoRoutes} from './gamingo-routes.js';
import {createGamingoFunProvider} from './gamingo-provider.js';
import {gamingoReturnRoute,gamingoReturnUrlRoute} from '../src/lib/gamingoReturn.ts';

test('organizer installs for all players; only fun sessions are signed; expiry and removal stop play', async()=>{
  let member=true, installed=false, user=46, body, status, data, realReply=false;
  const calls=[];
  const covers = ['cauldron-of-chaos', 'corebreach', 'golden-peaks-of-kunlun', 'monkey-feast', 'nice-try', 'red-horizon', 'strata', 'tartarus-shattered', 'velvet-climax'];
  const provider=createGamingoFunProvider({operatorId:'test',keyId:'key_1234567890abcdef',secret:'test-only',fetchImpl:async(url,init)=>{
    calls.push([url,init]);return {ok:true,json:async()=>init.method==='POST'?{mode:realReply?'real':'fun',currency:'G',launch_url:'https://games.gamingo.partners/play/neon-drift/?session=s1&launch=test-only',embed_url:'https://rgs.gamingo.partners/embed/v1/play?launch=test-only',embedding:{embeddable:true,allowed_origins:['https://openplayers.live','https://*.casino.example']}}:
    {sandbox:true,test_operator:true,games:[{game_id:'neon-drift',title:'Example',enabled:true,maintenance:false,assets:{cover:{url:'https://games.gamingo.partners/img/example.webp'}}},
      ...covers.map(game_id => ({game_id,title:game_id,enabled:true,maintenance:false}))]}};
  }});
  const fn=createGamingoRoutes({catalogOwner:'46',funJurisdiction:'intl',getSetting:()=>installed,setSetting:(_,v)=>{installed=v},
    funProvider:()=>provider,requireUser:()=>({id:user}),readBody:()=>body,gamingo:{readiness:()=>({organizer_membership_active:member})},json:(_,s,d)=>{status=s;data=d}});
  let origin='https://openplayers.live';
  async function req(id,method,payload,suffix=''){user=id;body=payload;await fn({method,headers:origin?{origin}:{}},{setHeader(){}},new URL('https://local/api/marketplace/gamingo/free-play'+suffix));return status;}
  assert.equal(await req(12,'PUT',{installed:true}),403);
  assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),403);
  assert.equal(calls.length,0);
  assert.equal(await req(46,'PUT',{installed:true}),200);
  assert.equal(await req(12,'GET'),200);assert.deepEqual(data.games.slice(0,1),[{id:'neon-drift',title:'Example',cover:'/assets/gamingo/games/neon-drift.webp'}]);
  for (const id of covers) {
    const cover = data.games.find(game => game.id === id)?.cover;
    assert.equal(cover, '/assets/gamingo/games/' + id + '.webp');
    assert.equal(readFileSync(new URL('../public' + cover, import.meta.url)).toString('ascii', 8, 12), 'WEBP');
  }
  assert.equal(await req(12,'POST',{gameId:'neon-drift',mode:'real'},'/launch'),400);
  assert.equal(await req(12,'POST',{gameId:'absent'},'/launch'),404);
  assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),200);
  assert.deepEqual(data,{embedUrl:'https://rgs.gamingo.partners/embed/v1/play?launch=test-only'});
  // A site Gamingo has not listed gets the top-level link, never a frame the browser would blank.
  const topLevel={launchUrl:'https://games.gamingo.partners/play/neon-drift/?session=s1&launch=test-only'};
  for (const elsewhere of ['https://unlisted.example','http://localhost:5199','https://casino.example',null]) {
    origin=elsewhere;assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),200);assert.deepEqual(data,topLevel);
  }
  origin='https://www.casino.example';assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),200);
  assert.deepEqual(data,{embedUrl:'https://rgs.gamingo.partners/embed/v1/play?launch=test-only'});
  origin='https://openplayers.live';
  const posts=calls.filter(([,i])=>i.method==='POST');assert.equal(posts.length,6);
  assert.deepEqual(JSON.parse(posts[0][1].body),{
    player_id:'play-12',game_id:'neon-drift',jurisdiction:'intl',mode:'fun',currency:'G',
    lobby_url:'https://openplayers.live/api/marketplace/gamingo/return?to=casino',cashier_url:'https://openplayers.live/api/marketplace/gamingo/return?to=cashier',
  });
  assert.deepEqual(JSON.parse(posts[1][1].body),{
    player_id:'play-12',game_id:'neon-drift',jurisdiction:'intl',mode:'fun',currency:'G',
    lobby_url:'https://unlisted.example/api/marketplace/gamingo/return?to=casino',cashier_url:'https://unlisted.example/api/marketplace/gamingo/return?to=cashier',
  });
  assert.deepEqual(JSON.parse(posts[2][1].body),{player_id:'play-12',game_id:'neon-drift',jurisdiction:'intl',mode:'fun',currency:'G'});
  assert.deepEqual(JSON.parse(posts[4][1].body),{player_id:'play-12',game_id:'neon-drift',jurisdiction:'intl',mode:'fun',currency:'G'});
  assert.deepEqual(JSON.parse(posts[5][1].body),{
    player_id:'play-12',game_id:'neon-drift',jurisdiction:'intl',mode:'fun',currency:'G',
    lobby_url:'https://www.casino.example/api/marketplace/gamingo/return?to=casino',cashier_url:'https://www.casino.example/api/marketplace/gamingo/return?to=cashier',
  });
  // Referer fallback supplies the page origin when Origin header is omitted.
  await fn({method:'POST',headers:{referer:'https://www.casino.example/#/casino'}},{setHeader(){}},new URL('https://local/api/marketplace/gamingo/free-play/launch'));
  assert.deepEqual(data,{embedUrl:'https://rgs.gamingo.partners/embed/v1/play?launch=test-only'});
  assert.ok(calls.every(([u])=>u.startsWith('https://rgs.gamingo.partners/b2b/v1/games?') || u==='https://rgs.gamingo.partners/b2b/v1/sessions'));
  realReply=true;assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),503);
  const n=calls.length;member=false;assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),403);
  member=true;assert.equal(await req(46,'PUT',{installed:false}),200);assert.equal(await req(12,'POST',{gameId:'neon-drift'},'/launch'),403);
  assert.equal(calls.length,n);
});

test('platform publication is bound to the configured organizer, separate from organizer opt-in and restricted to active sandbox membership', async()=>{
  const settings=new Map();let member=true;
  const read=async(sponsor,jur='intl')=>{
    let result;
    const handler=createGamingoRoutes({catalogOwner:'46',platformDemoOwner:sponsor,funJurisdiction:jur,
      getSetting:(k,fallback)=>settings.get(k)??fallback,requireUser:()=>({id:12}),
      gamingo:{readiness:()=>({organizer_membership_active:member})},
      funProvider:()=>({games:async()=>({games:[{game_id:'x',title:'X',enabled:true,maintenance:false}]})}),
      json:(_,s,d)=>{assert.equal(s,200);result=d}});
    await handler({method:'GET'},{setHeader(){}},new URL('https://local/api/marketplace/gamingo/free-play'));return result;
  };
  assert.equal((await read('99')).installed,false);
  const d=await read('46');assert.equal(d.installed,true);assert.equal(d.organizerInstalled,false);assert.equal(d.canManage,false);
  assert.equal((await read('46','')).installed,false);
  member=false;assert.equal((await read('46')).installed,false);member=true;
  settings.set('gamingo_platform_demo_46',false);assert.equal((await read('46')).installed,false);
});

test('GamingoFreePlay keeps every game inside OpenPlayers with sandboxed iframe and desktop bridge', () => {
  const src = readFileSync(new URL('../src/components/GamingoFreePlay.tsx', import.meta.url), 'utf8');
  assert.match(src, /<iframe[^>]*sandbox="allow-scripts allow-same-origin"/);
  assert.doesNotMatch(src, /allow-top-navigation/);
  assert.doesNotMatch(src, /allow-popups/);
  assert.doesNotMatch(src, /target="_blank"/);
  assert.doesNotMatch(src, /window\.open/);
  assert.doesNotMatch(src, /in a new tab/i);
  assert.match(src, /desktop\.openGame\(launchUrl,title\)/);
  assert.match(src, /gamingoReturnRoute/);
  assert.match(src, /gamingoReturnUrlRoute/);
});

test('gamingo /return endpoint and parent return helpers route back inside OpenPlayers', async () => {
  assert.equal(gamingoReturnRoute('https://openplayers.live', { type: 'openplayers-gamingo-return', to: 'casino' }, 'https://openplayers.live'), '/casino');
  assert.equal(gamingoReturnRoute('https://openplayers.live', { type: 'openplayers-gamingo-return', to: 'cashier' }, 'https://openplayers.live'), '/cashier');
  assert.equal(gamingoReturnRoute('https://evil.example', { type: 'openplayers-gamingo-return', to: 'cashier' }, 'https://openplayers.live'), null);
  assert.equal(gamingoReturnRoute('https://openplayers.live', { type: 'other', to: 'cashier' }, 'https://openplayers.live'), null);
  assert.equal(gamingoReturnUrlRoute('https://openplayers.live/api/marketplace/gamingo/return?to=cashier', 'https://openplayers.live'), '/cashier');
  assert.equal(gamingoReturnUrlRoute('https://openplayers.live/#/casino', 'https://openplayers.live'), '/casino');
  assert.equal(gamingoReturnUrlRoute('https://evil.example/api/marketplace/gamingo/return?to=cashier', 'https://openplayers.live'), null);

  let authed = 0;
  const handler = createGamingoRoutes({
    requireUser: () => { authed++; return null; },
    json: () => {},
  });
  for (const [to, expectedHref] of [['casino', '/#/casino'], ['cashier', '/#/cashier'], ['other', '/#/casino']]) {
    let status; let headers; let body = '';
    const res = {
      writeHead(s, h) { status = s; headers = h; },
      end(chunk) { body = String(chunk || ''); },
    };
    const handled = await handler(
      { method: 'GET', headers: {} },
      res,
      new URL(`https://openplayers.live/api/marketplace/gamingo/return?to=${to}`),
    );
    assert.equal(handled, true);
    assert.equal(status, 200);
    assert.equal(headers['x-frame-options'], undefined);
    assert.match(headers['content-security-policy'], /frame-ancestors 'self' https:\/\/rgs\.gamingo\.partners/);
    assert.match(headers['content-security-policy'], /script-src 'sha256-[A-Za-z0-9+/=]+'/);
    assert.ok(body.includes(expectedHref), body);
  }
  assert.equal(authed, 0);

  let headStatus; let headBody = null;
  await handler(
    { method: 'HEAD', headers: {} },
    { writeHead(s) { headStatus = s; }, end(c) { headBody = c; } },
    new URL('https://openplayers.live/api/marketplace/gamingo/return?to=cashier'),
  );
  assert.equal(headStatus, 200);
  assert.equal(headBody, '');

  let postStatus; let postHeaders;
  await handler(
    { method: 'POST', headers: {} },
    { writeHead(s, h) { postStatus = s; postHeaders = h; }, end() {} },
    new URL('https://openplayers.live/api/marketplace/gamingo/return?to=casino'),
  );
  assert.equal(postStatus, 405);
  assert.equal(postHeaders.allow, 'GET, HEAD');
});
