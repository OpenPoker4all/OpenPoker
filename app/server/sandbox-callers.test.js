// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const tools = new URL('../tools/', import.meta.url);

test('every browser smoke that starts a sandbox stops it on Ctrl-C and CI stops', () => {
  // A smoke with no stop signal leaves the backend running and its data behind on SIGTERM.
  const callers = readdirSync(tools).filter((file) => file.endsWith('.mjs') && file !== 'contributor-sandbox.mjs')
    .map((file) => [file, readFileSync(new URL(file, tools), 'utf8')])
    .filter(([, source]) => /\bstartSandbox\(/.test(source));
  assert.ok(callers.length > 10, 'the smokes that start a sandbox were found');
  const unstoppable = callers.filter(([, source]) => !/startSandbox\(\{[^)]*\bsignal\b/.test(source)).map(([file]) => file);
  assert.deepEqual(unstoppable, []);
});
