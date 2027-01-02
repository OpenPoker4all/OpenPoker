// SPDX-License-Identifier: AGPL-3.0-only
// Loaded into a test server before its own code (node --import). Requests to NervixPay go to the simulator and
// every other connection that would leave this computer is refused, whichever library opens it.
//
// NERVIXPAY_SIM_ORIGIN    where requests to NervixPay go: the simulator, or later a test service
// NERVIXPAY_SIM_TEST_MODE 'on' when that service has a real test mode: only test credentials may be used, and
//                         test answers are shown to OpenPoker as the live ones it expects
// NERVIXPAY_SIM_POLL_MS   how often the 30-second payment checks run
// NERVIXPAY_SIM_WAIT_MS   how long OpenPoker waits for an answer instead of 10 seconds
// NERVIXPAY_SIM_REFUSED   file that lists the refused connections
import { appendFileSync } from 'node:fs';
import net from 'node:net';

const PROVIDER = 'https://nervixpay.live';
const { NERVIXPAY_SIM_ORIGIN: target, NERVIXPAY_SIM_TEST_MODE: testMode, NERVIXPAY_SIM_REFUSED: refusedFile } = process.env;
const pollMs = Number(process.env.NERVIXPAY_SIM_POLL_MS) || 0, waitMs = Number(process.env.NERVIXPAY_SIM_WAIT_MS) || 0;
if (!target) throw new Error('NERVIXPAY_SIM_ORIGIN is required: payment tests never use the real service.');

const LOCAL = new Set(['127.0.0.1', '::1', 'localhost']);
const targetUrl = new URL(target);
if (testMode !== 'on' && !LOCAL.has(targetUrl.hostname)) throw new Error('The simulator must run on this computer.');
const allowedHosts = testMode === 'on' ? new Set([...LOCAL, targetUrl.hostname]) : LOCAL;

function refuse(what) {
  if (refusedFile) appendFileSync(refusedFile, `${what}\n`);
  return Object.assign(new Error(`Payment tests may not contact ${what}`), { code: 'EPAYMENTTESTOFFLINE' });
}

const connect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const given = options !== null && typeof options === 'object' ? options : { port: options, host: typeof args[1] === 'string' ? args[1] : undefined };
  const host = given.host || 'localhost';
  if (!given.path && !allowedHosts.has(host)) { process.nextTick(() => this.destroy(refuse(host))); return this; }
  return connect.apply(this, args);
};

const realFetch = globalThis.fetch;
const provenTest = new Set();

/** With a real test mode: no request leaves with a credential that has not just proved it is a test one. */
async function requireTestCredential(init) {
  const bearer = new Headers(init.headers).get('authorization');
  if (!bearer) {
    if (JSON.parse(init.body || '{}').mode === 'live') throw refuse('NervixPay in live mode');
    return;
  }
  if (provenTest.has(bearer)) return;
  const response = await realFetch(`${target}/api/v1/verify`, { headers: { authorization: bearer }, redirect: 'error' });
  if (response.ok && (await response.json()).credential?.mode !== 'test') throw refuse('NervixPay with a live credential');
  if (response.ok) provenTest.add(bearer);
}

/** OpenPoker ignores test payments and test credentials by design, so test answers are relabelled here only. */
function asLive(value) {
  if (Array.isArray(value)) return value.map(asLive);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
    key === 'mode' && item === 'test' ? 'live' : key === 'test' && item === true ? false : asLive(item)]));
}

globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
  if (url.origin !== PROVIDER) {
    if (!LOCAL.has(url.hostname)) throw refuse(url.host);
    return realFetch(input, init);
  }
  const destination = target + url.pathname + url.search;
  if (testMode !== 'on') return realFetch(destination, init);
  // A connection request made as live becomes a test one before it is sent.
  const body = url.pathname === '/api/agent/device/request' ? JSON.stringify({ ...JSON.parse(init.body), mode: 'test' }) : init.body;
  await requireTestCredential({ ...init, body });
  const response = await realFetch(destination, { ...init, body });
  const text = await response.text();
  let answer = text;
  try { answer = JSON.stringify(asLive(JSON.parse(text))); } catch { /* not JSON: passed on unchanged */ }
  return new Response(answer || null, { status: response.status, headers: { 'content-type': 'application/json' } });
};

if (waitMs) {
  const timeout = AbortSignal.timeout;
  AbortSignal.timeout = (ms) => timeout.call(AbortSignal, ms === 10_000 ? waitMs : ms);
}
if (pollMs) {
  const interval = globalThis.setInterval;
  // The socket heartbeat also runs every 30 seconds and keeps its pace.
  globalThis.setInterval = (fn, ms, ...args) => interval(fn, ms === 30_000 && !String(fn).includes('isAlive') ? pollMs : ms, ...args);
}
