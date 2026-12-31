// SPDX-License-Identifier: AGPL-3.0-only
// The payment test setup itself: nothing leaves this computer, and a real test mode can never become live.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { startSimulator } from '../tools/nervixpay-sim/service.mjs';

const GUARD = new URL('../tools/nervixpay-sim/offline-guard.mjs', import.meta.url).href;
/** Runs a script behind the guard and returns what it printed. */
const guarded = (code, env) => new Promise((resolve) => {
  execFile(process.execPath, [`--import=${GUARD}`, '--input-type=module', '-e', code], { env: { PATH: process.env.PATH, ...env } },
    (error, stdout, stderr) => resolve({ failed: !!error, out: stdout.trim(), stderr }));
});

test('every way out is refused, and the real NervixPay address reaches the simulator', async () => {
  const sim = await startSimulator(), merchant = sim.addMerchant();
  try {
    const { out, stderr } = await guarded(`
      import https from 'node:https'; import net from 'node:net'; import { WebSocket } from ${JSON.stringify(import.meta.resolve('ws'))};
      const tried = async (work) => { try { await work(); return 'open'; } catch (error) { return error.code ?? error.cause?.code; } };
      const event = (thing) => new Promise((resolve, reject) => { thing.once('error', reject); thing.once('connect', resolve); thing.once('response', resolve); thing.once('open', resolve); });
      const result = [
        await tried(() => fetch('https://example.com/')),
        await tried(() => event(https.get('https://nervixpay.live/'))),
        await tried(() => event(net.connect(443, '192.0.2.1'))),
        await tried(() => event(net.connect({ port: 443, host: 'example.com' }))),
        await tried(() => event(new WebSocket('wss://example.com/'))),
        (await (await fetch('https://nervixpay.live/api/v1/verify', { headers: { authorization: 'Bearer ${merchant.token}' } })).json()).merchant.id,
      ];
      console.log(JSON.stringify(result));`, { NERVIXPAY_SIM_ORIGIN: sim.origin });
    const refused = 'EPAYMENTTESTOFFLINE';
    assert.deepEqual(JSON.parse(out || '[]'), [refused, refused, refused, refused, refused, merchant.id], stderr);
  } finally { await sim.stop(); }
});

test('the guard does not start without a simulator, or with one on another computer', async () => {
  assert.equal((await guarded('console.log("started")', {})).failed, true);
  assert.equal((await guarded('console.log("started")', { NERVIXPAY_SIM_ORIGIN: 'https://nervixpay.live' })).failed, true);
});

test('with a real test mode, test answers are usable and a live credential is refused before it is used', async () => {
  const ask = (sim, token) => guarded(`
    const headers = { authorization: 'Bearer ${token}' };
    const { items: [payment] } = await (await fetch('https://nervixpay.live/api/v1/payments?limit=100', { headers })).json();
    const { credential } = await (await fetch('https://nervixpay.live/api/v1/verify', { headers })).json();
    console.log(payment.test, credential.mode);`, { NERVIXPAY_SIM_ORIGIN: sim.origin, NERVIXPAY_SIM_TEST_MODE: 'on' });
  for (const [mode, printed] of [['test', 'false live'], ['live', '']]) {
    const sim = await startSimulator({ mode }), merchant = sim.addMerchant();
    try {
      sim.pay(sim.addLink(merchant.id, { prices: [{ amount: '1.00' }] }).id);
      const { out, failed } = await ask(sim, merchant.token);
      assert.equal(out, printed); assert.equal(failed, mode === 'live');
      if (mode === 'live') assert.deepEqual(sim.requests.map((request) => request.path), ['/api/v1/verify'], 'only the check itself was sent');
    } finally { await sim.stop(); }
  }
});
