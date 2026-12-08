import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const err = (status, message = `Request failed (${status})`) => Object.assign(new Error(message), { status });

test('admin refusals from the public site read as "use the private connection"', async () => {
  const { isPrivateAdminRefusal, ADMIN_PRIVATE_URL } = await import('../src/lib/adminAccess.ts');
  assert.equal(ADMIN_PRIVATE_URL, 'https://localhost:5197');
  // The public edge has no /api/admin route at all.
  assert.equal(isPrivateAdminRefusal(err(404)), true);
  // The game port refuses admin even with an admin session.
  assert.equal(isPrivateAdminRefusal(err(403, 'Admin access is restricted')), true);
  // Real failures stay errors.
  assert.equal(isPrivateAdminRefusal(err(403, 'admin only')), false);
  assert.equal(isPrivateAdminRefusal(err(401, 'unauthorized')), false);
  assert.equal(isPrivateAdminRefusal(err(500, 'boom')), false);
  assert.equal(isPrivateAdminRefusal(new Error('offline')), false);
  assert.equal(isPrivateAdminRefusal(null), false);
});

test('the Admin page shows the private-connection notice instead of a broken panel', () => {
  const src = readFileSync(new URL('../src/pages/Admin.tsx', import.meta.url), 'utf8');
  assert.match(src, /isPrivateAdminRefusal\(e\)/, 'a refused admin load is recognised');
  assert.match(src, /if \(privateOnly\)/, 'the page renders the notice when admin is refused');
  assert.match(src, /ADMIN_PRIVATE_URL/, 'the notice names the private address');
});
