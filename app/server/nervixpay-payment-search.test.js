// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { findPayments, paymentsForPath, LOOKUPS_PER_RUN, RUN_MS } from './nervixpay-payment-search.js';

const others = (count) => Array.from({ length: count }, (_, n) => ({ id: `other-${n}`, customerReference: `other-${n}` }));
function merchant(payments, { broken = [] } = {}) {
  const asked = [];
  return { asked, recentPayments: async () => payments.slice(0, 100),
    paymentsFor: async (reference) => { asked.push(reference); if (broken.includes(reference)) throw new Error('unreachable'); return payments.filter((p) => p.customerReference === reference); } };
}
const ids = (payments) => payments.map((p) => p.id);

test('a list that is not full holds every payment, so nothing else is asked', async () => {
  const provider = merchant([...others(98), { id: 'mine', customerReference: 'a' }]);
  assert.equal((await findPayments(provider, ['a', 'b'])).length, 99);
  assert.deepEqual(provider.asked, []);
});

test('a payment pushed out of a full list is found by its reference, and a listed one is returned once', async () => {
  const provider = merchant([{ id: 'listed', customerReference: 'a' }, ...others(120), { id: 'old', customerReference: 'b' }]);
  const found = ids(await findPayments(provider, ['a', 'b']));
  assert.deepEqual(provider.asked, ['a', 'b']);
  assert.ok(found.includes('old'));
  assert.equal(found.filter((id) => id === 'listed').length, 1);
});

test('one lookup that fails does not lose the others', async () => {
  const provider = merchant([...others(120), { id: 'old', customerReference: 'b' }], { broken: ['a'] });
  assert.ok(ids(await findPayments(provider, ['a', 'b'])).includes('old'));
});

test('a merchant whose list cannot be read is reported, not taken for empty', async () => {
  await assert.rejects(findPayments({ recentPayments: async () => { throw new Error('unreachable'); } }, ['a']), /unreachable/);
});

test('many open requests are asked for in turns, so every one is reached', async () => {
  const references = Array.from({ length: LOOKUPS_PER_RUN * 2 + 1 }, (_, n) => `r-${n}`), provider = merchant(others(120));
  for (let run = 0; run < 3; run++) {
    const before = provider.asked.length;
    await findPayments(provider, references, () => run * RUN_MS);
    assert.ok(provider.asked.length - before <= LOOKUPS_PER_RUN);
  }
  assert.deepEqual([...provider.asked].sort(), [...references].sort());
});

test('a reference is encoded in the address', () => {
  assert.equal(paymentsForPath('funding:a&limit=1'), '/payments?limit=100&customerReference=funding%3Aa%26limit%3D1');
});
