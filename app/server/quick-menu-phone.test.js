// The desktop account menu (QuickMenu) is hidden on a phone, where the Profile tab replaces it.
// Its blurred backdrop must go with it: a menu opened at desktop width and then shown at phone
// width must not leave an empty blur over the page. Escape and navigation close it too.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/phone-shell.css'), 'utf8');
const menu = fs.readFileSync(path.join(root, 'src/components/QuickMenu.tsx'), 'utf8');

test('the phone shell hides the quick menu backdrop along with the menu', () => {
  const phone = css.slice(css.indexOf('@media (max-width: 760px)', css.indexOf('Phone shell v2')));
  const rule = phone.match(/^\s*([^{}]*\.quick-menu[^{}]*)\{\s*display:\s*none\s*!important;?\s*\}/m);
  assert.ok(rule, 'phone rule hiding the quick menu');
  assert.match(rule[1], /\.quick-backdrop/);
});

test('Escape and a route change close the quick menu', () => {
  assert.match(menu, /e\.key === 'Escape'/);
  assert.match(menu, /\[route\]/, 'closes when the route changes');
});
