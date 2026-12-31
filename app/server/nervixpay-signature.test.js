// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyNervixPaySignature } from './nervixpay-signature.js';

const secret = 'example-secret', rawBody = '{"event":"payment.paid","itemName":"Café"}', event = 'payment.paid', delivery = '99999999-8888-4777-8666-555555555555';
const now = Date.parse('2026-12-31T00:00:00Z'), t = now / 1000;
const hex = (message, key = secret) => createHmac('sha256', key).update(message).digest('hex');
const v1 = hex(`${t}.${rawBody}`), v2 = hex(`${t}.${event}.${delivery}.${rawBody}`);
const check = (header, change = {}) => verifyNervixPaySignature({ rawBody, header, event, delivery, secret, now, ...change });

test('the three-part signature, each version alone and later additions are accepted', () => {
  for (const header of [`t=${t},v1=${v1},v2=${v2}`, `t=${t},v1=${v1}`, `t=${t},v2=${v2}`, `v2=${v2}, v1=${v1}, t=${t}`, `t=${t},v1=${v1},v2=${v2},v3=later`]) assert.equal(check(header), true, header);
  assert.equal(check(`t=${t},v1=${v1}`, { event: undefined, delivery: undefined }), true, 'v1 needs no headers');
});

test('a wrong, missing, doubled or malformed part is refused', () => {
  const bad = '0'.repeat(64);
  for (const header of [undefined, '', 'v1', `t=${t}`, `v1=${v1}`, `v1=${v1},v2=${v2}`, `t=${t},v1=${bad}`, `t=${t},v1=${v1},v2=${bad}`, `t=${t},v1=${bad},v2=${v2}`,
    `t=${t},v1=${v2},v2=${v1}`, `t=${t},v3=${v1}`, `t=${t},v1=${v1},v1=${v1}`, `t=${t},t=${t},v1=${v1}`, `t=${t},v1=${v1},`, `t=${t} v1=${v1}`, `t=${t}.0,v1=${v1}`, `t=${t},v1=${v1.slice(1)}`]) {
    assert.equal(check(header), false, String(header));
  }
});

test('anything that was signed cannot be changed', () => {
  const header = `t=${t},v1=${v1},v2=${v2}`;
  for (const change of [{ rawBody: `${rawBody} ` }, { event: 'payment.other' }, { delivery: 'another' }, { event: '' }, { delivery: undefined }, { secret: 'other' }, { secret: '' }]) assert.equal(check(header, change), false, JSON.stringify(change));
  assert.equal(check(`t=${t + 1},v1=${v1},v2=${v2}`), false);
});

test('a notice more than five minutes old or ahead is refused', () => {
  const header = `t=${t},v1=${v1},v2=${v2}`;
  for (const [seconds, accepted] of [[300, true], [301, false], [-300, true], [-301, false]]) assert.equal(check(header, { now: now + seconds * 1000 }), accepted, String(seconds));
});
