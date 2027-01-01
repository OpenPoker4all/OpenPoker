import test from 'node:test';
import assert from 'node:assert/strict';
import { HTML_CSP, htmlSecurityHeaders, readEmbedOrigin } from './security.js';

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
