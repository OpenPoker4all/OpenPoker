// SPDX-License-Identifier: AGPL-3.0-only
// Players stay signed in: reopening the app with a saved session goes straight in; logging out still ends it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const store = fs.readFileSync(path.join(import.meta.dirname, '..', 'src/lib/store.tsx'), 'utf8');

test('a fresh open shows the login screen only when there is no saved session', () => {
  assert.match(store, /if \(!enteredThisSession\(\) && !getToken\(\)\) \{\n\s+setGuest\(false\);\n\s+setUser\(null\);\n\s+setLoading\(false\);\n\s+return;\n\s+\}/);
  assert.match(store, /await refreshUser\(3\);\n\s+if \(getToken\(\)\) markEntered\(\);\n\s+setLoading\(false\);/);
});

test('a rejected session and logging out still sign the player out', () => {
  assert.match(store, /if \(error\?\.status === 401 \|\| error\?\.status === 403\) \{\n\s+setToken\(null\);/);
  assert.match(store, /const logout = useCallback\(async \(\) => \{[\s\S]*?clearEntered\(\);\n\s+setToken\(null\);/);
});
