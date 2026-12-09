// GG celebrates a big Mystery envelope (gold title, fireworks, rainbow). An envelope is big when it
// is worth at least four of the pool's smallest envelopes: the jackpot and the tier below it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildMysteryEnvelopePool, isBigMysteryEnvelope } from './gg-tournament-rules.js';

test('the jackpot and the second tier are big; base envelopes are not', () => {
  const pool = buildMysteryEnvelopePool(10_000, 20);
  const all = pool.envelopes;
  const base = Math.min(...all);
  assert.equal(isBigMysteryEnvelope(all[0], pool), true, 'jackpot');
  assert.equal(isBigMysteryEnvelope(base, pool), false, 'base envelope');
  assert.equal(isBigMysteryEnvelope(base * 4, pool), true, 'four base envelopes');
});

test('drawn envelopes still count toward the pool, and a one-envelope pool has no big prize', () => {
  assert.equal(isBigMysteryEnvelope(400, { envelopes: [100], drawn: [400, 100] }), true);
  assert.equal(isBigMysteryEnvelope(500, { envelopes: [], drawn: [500] }), false);
  assert.equal(isBigMysteryEnvelope(500, null), false);
});

test('the table sends the flag and the reveal celebrates it', () => {
  const table = readFileSync(new URL('./table.js', import.meta.url), 'utf8');
  assert.match(table, /bigPrize: award\.bigPrize/);
  const page = readFileSync(new URL('../src/pages/TablePage.tsx', import.meta.url), 'utf8');
  assert.match(page, /big:!!evt\.bigPrize/);
  const tsx = readFileSync(new URL('../src/components/BountyReveal.tsx', import.meta.url), 'utf8');
  assert.match(tsx, /className="bounty-big-title"/);
  assert.match(tsx, /className="bounty-fireworks"/);
  assert.match(tsx, /className="bounty-rainbow"/);
  const css = readFileSync(new URL('../src/components/bounty-reveal.css', import.meta.url), 'utf8');
  assert.match(css, /@keyframes bounty-firework/);
  assert.match(css, /\.bounty-reveal\.big\.revealed \.bounty-rainbow/);
});
