// Casino tab: visitors, guest accounts and signed-in players each get the right top-of-page view.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { casinoAccess } from '../src/lib/casinoAccess.ts';
import { accountIdentity } from '../src/lib/accountHub.ts';

const viewFor = (user) => casinoAccess(user, accountIdentity(user));

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('a visitor with no account is offered guest play and log in', () => {
  const view = viewFor(null);
  assert.equal(view.kind, 'visitor');
  assert.deepEqual(view.actions.map((a) => a.key), ['guest', 'login']);
  assert.equal(view.showGamingo, false);
});

test('a guest account sees its Guest badge, the shared upgrade copy and Create free account', () => {
  const view = viewFor({ id: 9, is_guest: true });
  assert.equal(view.kind, 'guest');
  assert.equal(view.badge, 'Guest');
  assert.match(view.copy, /Create a free account to keep chips/);
  assert.deepEqual(view.actions.map((a) => [a.key, a.label]), [['register', 'Create free account']]);
  assert.equal(view.showGamingo, true);
});

test('a signed-in player gets no banner and goes straight to Gamingo and the games', () => {
  const view = viewFor({ id: 1, is_guest: false });
  assert.equal(view.kind, 'player');
  assert.equal(view.showBanner, false);
  assert.equal(view.showGamingo, true);
});

test('the Casino page renders the access banner on phone and desktop and gates Gamingo through it', () => {
  const src = fs.readFileSync(path.join(root, 'src/pages/Casino.tsx'), 'utf8');
  assert.equal((src.match(/<CasinoAccessBanner \/>/g) || []).length, 2, 'banner on phone and desktop');
  assert.doesNotMatch(src, /\{user && <GamingoFreePlay/);
  assert.match(src, /access\.showGamingo && user && <GamingoFreePlay/);
});
