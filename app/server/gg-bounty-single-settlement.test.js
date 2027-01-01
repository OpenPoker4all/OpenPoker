// SPDX-License-Identifier: AGPL-3.0-only
// GG-curve bounty events outside the Play Money format wallet once funded the durable bounty
// ledger and also paid knockouts directly, so bounty money was paid twice. Each run plays the
// seeded event to completion on an isolated server and reconciles the wallet ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const audit = fileURLToPath(new URL('../../research/tournament-audit/gg-play-to-finish.mjs', import.meta.url));

function playToFinish(event, players, { formatWallet = false } = {}) {
  return new Promise((resolve) => {
    execFile(process.execPath, [audit, event, String(players)],
      { env: { ...process.env, AUDIT_PLAY_MONEY: formatWallet ? '1' : '0', AUDIT_DEADLINE_MS: '150000' }, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(JSON.parse(stdout.trim().split('\n').at(-1))));
  });
}

for (const [event, bountyShare] of [['gg-mystery-bounty-main', 1000], ['gg-bounty-hunters-pko', 500]]) {
  test(`${event} pays each funded bounty exactly once in the event's own unit`, { timeout: 200_000 }, async () => {
    const result = await playToFinish(event, 8);
    assert.deepEqual(result.findings, []);
    assert.equal(result.status, 'completed');
    assert.equal(result.bounties, 8 * bountyShare);
    const units = Object.keys(result.byKind).map((key) => key.split('/')[1]);
    assert.deepEqual([...new Set(units)], ['USD'], 'entries, prizes and bounties share one unit');
  });
}

test('a two-entry Mystery Bounty still pays out its funded bounties', { timeout: 200_000 }, async () => {
  // One paid place: the envelopes never open before the champion is alone.
  const result = await playToFinish('gg-mystery-bounty-main', 2, { formatWallet: true });
  assert.deepEqual(result.findings, []);
  assert.equal(result.status, 'completed');
  assert.equal(result.bounties, 2 * 1000, 'the undrawn bounty money goes to the champion');
});

test('every connected PKO finisher gets their own award across a table break and recovers a bubble refund', { timeout: 200_000 }, async () => {
  const result = await playToFinish('gg-bounty-hunters-pko', 12, { formatWallet: true });
  assert.deepEqual(result.findings, []);
  assert.equal(result.personalFinishes, 11);
  assert.equal(result.restoredRefund, 1080);
  assert.equal(result.bounties, 6000);
});
