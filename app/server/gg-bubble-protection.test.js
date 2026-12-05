// SPDX-License-Identifier: AGPL-3.0-only
// The lobby advertises Bubble Protection on GG events: a player who registered before the start
// and busts in the protected place just outside the money gets the entry back. This plays the
// seeded event to completion on an isolated server and reads the wallet ledger.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const audit = fileURLToPath(new URL('../../research/tournament-audit/gg-play-to-finish.mjs', import.meta.url));

test('the bubble player of a protected GG event gets the buy-in and fee back', { timeout: 200_000 }, async () => {
  const result = await new Promise((resolve) => {
    execFile(process.execPath, [audit, 'gg-daily-guarantees-nlh', '12'],
      { env: { ...process.env, AUDIT_DEADLINE_MS: '150000' }, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout) => resolve(JSON.parse(stdout.trim().split('\n').at(-1))));
  });
  assert.deepEqual(result.findings, []);
  assert.equal(result.status, 'completed');
  // Twelve entries: three places paid, one bubble place protected, entry 1,000 + 80.
  assert.equal(result.byKind['bubble_protection/PLAY'], 1080);
  assert.equal(result.prizes, result.publishedPool, 'the refund is promotional money, not pool money');
});
