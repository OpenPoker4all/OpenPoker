// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {
  SESSION_COOKIE,
  STAGING_SESSION_COOKIE,
  appendSetCookieHeader,
  buildClearSessionCookies,
  buildSessionCookie,
  cookieTokenFrom,
  parseCookies,
  sessionCookieDomain,
  sessionCookieName,
  tokenFrom,
} from './session-cookie.js';

test('parseCookies and cookieTokenFrom decode values and reject malformed tokens', () => {
  assert.deepEqual(
    { ...parseCookies(`foo=bar; ${SESSION_COOKIE}=tok_abc%2B1%2F2%3D; other="quoted"`) },
    { foo: 'bar', [SESSION_COOKIE]: 'tok_abc+1/2=', other: 'quoted' },
  );
  assert.equal(
    cookieTokenFrom({ headers: { cookie: `foo=bar; ${SESSION_COOKIE}=tok_abc-123` } }),
    'tok_abc-123',
  );
  assert.equal(
    cookieTokenFrom({ headers: { cookie: `${SESSION_COOKIE}=bad%20token%0Anewline` } }),
    null,
  );
});

test('tokenFrom prefers Authorization Bearer over cookie and honors allowCookie=false for admin routes', () => {
  const req = {
    headers: {
      authorization: 'Bearer explicit-bearer-tok',
      cookie: `${SESSION_COOKIE}=cookie-tok`,
    },
  };
  assert.equal(tokenFrom(req), 'explicit-bearer-tok');
  assert.equal(tokenFrom({ headers: { authorization: 'Bearer null', cookie: `${SESSION_COOKIE}=cookie-tok` } }), 'cookie-tok');
  assert.equal(tokenFrom({ headers: { authorization: 'Bearer undefined', cookie: `${SESSION_COOKIE}=cookie-tok` } }), 'cookie-tok');
  assert.equal(tokenFrom({ headers: { cookie: `${SESSION_COOKIE}=cookie-tok` } }), 'cookie-tok');
  assert.equal(
    tokenFrom({ headers: { cookie: `${SESSION_COOKIE}=cookie-tok` } }, { allowCookie: false }),
    null,
  );
  assert.equal(tokenFrom(req, { allowCookie: false }), 'explicit-bearer-tok');
});

test('sessionCookieDomain scopes across wildcard prod hosts while isolating staging, localhost, and IPs', () => {
  assert.equal(sessionCookieDomain('openplayers.live', 'openplayers.live'), '.openplayers.live');
  assert.equal(sessionCookieDomain('players-room.openplayers.live', 'openplayers.live'), '.openplayers.live');
  assert.equal(sessionCookieDomain('creator.openplayers.live:443', 'openplayers.live'), '.openplayers.live');
  assert.equal(sessionCookieDomain('staging.openplayers.live', 'openplayers.live'), null);
  assert.equal(sessionCookieDomain('pr1.staging.openplayers.live', 'openplayers.live'), null);
  assert.equal(sessionCookieDomain('localhost:5198', 'openplayers.live'), null);
  assert.equal(sessionCookieDomain('127.0.0.1:5198', 'openplayers.live'), null);
});

test('buildSessionCookie and buildClearSessionCookies produce expected HttpOnly attributes and work with writeHead', async () => {
  const prodReq = { headers: { host: 'openplayers.live', 'x-forwarded-proto': 'https' } };
  const prodCookie = buildSessionCookie('tok-xyz', prodReq, { baseDomain: 'openplayers.live' });
  assert.match(prodCookie, /^op_session=tok-xyz;/);
  assert.match(prodCookie, /Path=\//);
  assert.match(prodCookie, /HttpOnly/);
  assert.match(prodCookie, /SameSite=Lax/);
  assert.match(prodCookie, /Domain=\.openplayers\.live/);
  assert.match(prodCookie, /Secure/);

  const stagingReq = { headers: { host: 'staging.openplayers.live', 'x-forwarded-proto': 'https' } };
  const stagingCookie = buildSessionCookie('tok-stg', stagingReq, { baseDomain: 'openplayers.live' });
  assert.match(stagingCookie, /^op_staging_session=tok-stg;/);
  assert.doesNotMatch(stagingCookie, /Domain=/);
  assert.match(stagingCookie, /Secure/);

  // Inherited production Domain=.openplayers.live cookie sent alongside staging must never shadow or clear.
  assert.equal(sessionCookieName('staging.openplayers.live', 'openplayers.live'), STAGING_SESSION_COOKIE);
  assert.equal(
    tokenFrom({
      headers: {
        host: 'staging.openplayers.live',
        cookie: `${SESSION_COOKIE}=prod-tok; ${STAGING_SESSION_COOKIE}=stg-tok`,
      },
    }),
    'stg-tok',
  );
  assert.equal(
    tokenFrom({
      headers: {
        host: 'staging.openplayers.live',
        cookie: `${SESSION_COOKIE}=prod-tok`,
      },
    }),
    null,
  );
  const stagingClears = buildClearSessionCookies(stagingReq, { baseDomain: 'openplayers.live' });
  assert.equal(stagingClears.length, 1);
  assert.match(stagingClears[0], /^op_staging_session=;/);
  assert.doesNotMatch(stagingClears[0], /Domain=/);

  const localReq = { headers: { host: '127.0.0.1:5198' } };
  const localCookie = buildSessionCookie('tok-loc', localReq, { baseDomain: 'openplayers.live' });
  assert.doesNotMatch(localCookie, /Domain=/);
  assert.doesNotMatch(localCookie, /Secure/);

  const clears = buildClearSessionCookies(prodReq, { baseDomain: 'openplayers.live' });
  assert.equal(clears.length, 2);
  assert.ok(clears.some((c) => !c.includes('Domain=')));
  assert.ok(clears.some((c) => c.includes('Domain=.openplayers.live')));

  // Ensure appendSetCookieHeader survives subsequent writeHead calls as used by json(res, ...).
  // Node http.request honors custom Host headers (unlike fetch/undici which strips Host).
  const server = http.createServer((req, res) => {
    appendSetCookieHeader(res, buildSessionCookie('tok-http', req, { baseDomain: 'openplayers.live' }));
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end('{"ok":true}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = server.address().port;
    const setCookieHeader = await new Promise((resolve, reject) => {
      const rq = http.request(
        {
          hostname: '127.0.0.1',
          port,
          path: '/',
          method: 'GET',
          headers: { host: 'openplayers.live', 'x-forwarded-proto': 'https' },
        },
        (rs) => {
          rs.resume();
          resolve([].concat(rs.headers['set-cookie'] || []).join('; '));
        },
      );
      rq.on('error', reject);
      rq.end();
    });
    assert.match(setCookieHeader, /op_session=tok-http/);
    assert.match(setCookieHeader, /Domain=\.openplayers\.live/);
  } finally {
    server.close();
  }
});
