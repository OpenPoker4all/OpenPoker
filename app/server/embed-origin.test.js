import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { HTML_CSP, embedOriginFor, htmlSecurityHeaders, readEmbedOrigin } from './security.js';
import { accountIdentity } from '../src/lib/accountHub.ts';
import { FRAMED, accountTabUrl, isFramed, opensAccount, tokenKeyFor } from '../src/lib/framed.ts';

const WORLD = 'https://world.example.org';
const directives = (headers) => headers['content-security-policy'].split('; ');

test('no website may frame a page unless the operator names one', () => {
  const headers = htmlSecurityHeaders(readEmbedOrigin(undefined));
  assert.equal(headers['x-frame-options'], 'DENY');
  assert.equal(headers['content-security-policy'], HTML_CSP);
  assert.ok(directives(headers).includes("frame-ancestors 'none'"));
});

test('the named website, and only it, may frame a page; every other rule stays', () => {
  const headers = htmlSecurityHeaders(readEmbedOrigin(WORLD));
  assert.equal('x-frame-options' in headers, false);
  assert.equal(headers['x-content-type-options'], 'nosniff');
  assert.equal(headers['referrer-policy'], 'no-referrer');
  const closed = HTML_CSP.split('; ');
  assert.deepEqual(directives(headers).filter((d) => !closed.includes(d)), [`frame-ancestors ${WORLD}`]);
  assert.deepEqual(closed.filter((d) => !directives(headers).includes(d)), ["frame-ancestors 'none'"]);
});

test('anything but one exact https origin stops the server', () => {
  for (const none of [undefined, '', '  ']) assert.equal(readEmbedOrigin(none), null);
  for (const bad of ['*', 'https:', 'http://world.example.org', `${WORLD}/`, 'https://*.example.org', `${WORLD} https://other.example.org`, `${WORLD}; script-src *`]) {
    assert.throws(() => readEmbedOrigin(bad), /GGPOKER_EMBED_ORIGIN/, bad);
  }
});

test('only the public address may be framed, never the operator, club, creator or legacy one', () => {
  const at = (host, site = 'https://openplayers.live') => embedOriginFor(host, site, WORLD);
  assert.equal(at('openplayers.live'), WORLD);
  assert.equal(at('OpenPlayers.live'), WORLD);
  for (const host of [undefined, '', 'localhost:5197', '127.0.0.1:5198', 'www.openplayers.live', 'dangg.live', 'redclub.openplayers.live', 'creator.openplayers.live', 'openplayers.live.']) {
    assert.equal(at(host), null, String(host));
  }
  for (const site of [undefined, '', 'openplayers']) assert.equal(embedOriginFor('openplayers.live', site, WORLD), null, 'no usable public address');
  assert.equal(embedOriginFor('openplayers.live', 'https://openplayers.live', null), null);
});

test('a framed page keeps a guest session of its own and never opens an account', () => {
  const page = {};
  assert.equal(isFramed({ self: page, top: page }), false);
  assert.equal(isFramed({ self: page, top: {} }), true);
  assert.equal(FRAMED, false, 'no window at all is not a frame');
  assert.equal(tokenKeyFor(false), 'ggpoker.token');
  assert.notEqual(tokenKeyFor(true), tokenKeyFor(false));
  for (const path of ['login', 'register', 'recover', 'session', 'reset', 'forgot', 'email/confirm', 'a-later-one']) assert.equal(opensAccount(`/api/auth/${path}`), true, path);
  for (const path of ['/api/auth/guest', '/api/auth/logout', '/api/me', '/api/lobby']) assert.equal(opensAccount(path), false, path);
});

test('no page reads the player\'s own session around getToken', () => {
  const src = new URL('../src/', import.meta.url);
  const readers = readdirSync(src, { recursive: true }).filter((file) => /\.tsx?$/.test(file) && readFileSync(new URL(file, src), 'utf8').includes("'ggpoker.token'"));
  assert.deepEqual(readers.map((file) => file.replaceAll('\\', '/')), ['lib/framed.ts']);
});

test('the account tab keeps the page to return to', () => {
  assert.equal(accountTabUrl('https://openplayers.live', '/', 'login'), 'https://openplayers.live/#/login?form=login');
  assert.equal(accountTabUrl('https://openplayers.live', '/login?form=login&returnTo=c%2Fred', 'register'), 'https://openplayers.live/#/login?form=register&returnTo=c%2Fred');
});

test('a framed guest is not promised that an account keeps their progress', () => {
  assert.equal(accountIdentity({ is_guest: true }, true).upgradeCopy, null);
  assert.match(accountIdentity({ is_guest: true }, false).upgradeCopy, /Create a free account/);
  const table = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(table, /is_guest && !FRAMED && <button[^\n]*Save guest progress/);
});
