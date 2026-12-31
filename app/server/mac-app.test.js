// The Mac app link on the sign-in page: shown only when the operator set a real download address.
import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './test-helpers.js';
import { macAppUrl } from './mac-app.js';
import { onMacBrowser } from '../src/lib/install.ts';

const DMG = 'https://downloads.example/App-1.0.0-mac.dmg';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/140 Safari/537.36';

test('only an https .dmg address is offered', () => {
  assert.equal(macAppUrl({ GGPOKER_MAC_APP_URL: ` ${DMG} ` }), DMG);
  for (const bad of [undefined, '', 'yes', 'http://downloads.example/App.dmg', 'https://downloads.example/App.zip',
    'javascript:alert(1)//.dmg', 'https://user:secret@downloads.example/App.dmg']) {
    assert.equal(macAppUrl({ GGPOKER_MAC_APP_URL: bad }), '', String(bad));
  }
});

test('the brand feed carries the address when it is set, and nothing when it is not', async () => {
  for (const [value, expected] of [[DMG, DMG], ['', undefined]]) {
    const srv = await startServer({ env: { GGPOKER_MAC_APP_URL: value } });
    try {
      assert.equal((await srv.get('/api/brand')).data.macApp, expected);
    } finally {
      await srv.stop();
    }
  }
});

test('the link is for browsers on a Mac: not iPads, other systems, or the app itself', (t) => {
  const saved = ['window', 'navigator'].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]);
  t.after(() => {
    for (const [name, own] of saved) {
      if (own) Object.defineProperty(globalThis, name, own);
      else delete globalThis[name];
    }
  });
  const on = (userAgent, { touch = 0, app = false, standalone = false } = {}) => {
    const set = (name, value) => Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    set('window', { matchMedia: () => ({ matches: standalone }), ...(app ? { ggDesktop: {} } : {}) });
    set('navigator', { userAgent, maxTouchPoints: touch });
    return onMacBrowser();
  };
  assert.equal(on(MAC), true);
  assert.equal(on(MAC, { touch: 5 }), false, 'an iPad reports a Mac');
  assert.equal(on(MAC, { app: true }), false);
  assert.equal(on(MAC, { standalone: true }), false);
  assert.equal(on('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), false);
});
