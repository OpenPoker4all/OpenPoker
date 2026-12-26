import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

globalThis.__APP_VERSION__ ??= 'test'; globalThis.__APP_BUILD__ ??= 'test';
const { showsOneTimeCode } = await import('../src/lib/versionCheck.ts');
const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');

test('an update waits while a recovery code is on screen', () => {
  assert.equal(showsOneTimeCode({ querySelector: (selector) => (selector === '.recovery-code' ? {} : null) }), true);
  assert.equal(showsOneTimeCode({ querySelector: () => null }), false);
  assert.match(read('components/RecoveryCode.tsx'), /className="recovery-code"/, 'the code still carries the name the check looks for');
});

test('both ways the page updates itself ask first', () => {
  const gate = read('components/VersionGate.tsx');
  const check = gate.slice(gate.indexOf('const check = useCallback'), gate.indexOf('}, [forceUpdate]);'));
  assert.ok(check.indexOf('if (showsOneTimeCode())') > 0 && check.indexOf('if (showsOneTimeCode())') < check.indexOf('await forceUpdate(server)'));
  assert.match(read('main.tsx'), /\|\| showsOneTimeCode\(\)\) return;\s*refreshing = true;/);
});
