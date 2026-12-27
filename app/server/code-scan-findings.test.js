import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { safeImageSource } from '../src/lib/imageSource.ts';
import { validatePluginRegistration } from './contributor-plugins.js';

const plugin = (playPath) => ({ id: 'test-plugin', name: 'Test plugin', summary: 'A test', version: '1.0.0', prNumber: 1, playPath });

test('a crafted plugin address is refused at once instead of stopping the server', () => {
  const started = performance.now();
  assert.throws(() => validatePluginRegistration(plugin(`/${'-'.repeat(27)}!`)), /Invalid contributor plugin/);
  assert.throws(() => validatePluginRegistration(plugin(`/${'a-'.repeat(20_000)}!`)), /Invalid contributor plugin/);
  assert.ok(performance.now() - started < 100, 'the check takes no noticeable time');
});

test('plugin addresses that worked before still do, and double slashes stay refused', () => {
  for (const good of ['/', '/casino', '/casino/', '/plugins/rake-lab', '/cashier?tab=nervixpay', '/marketplace/?plugin=nervix-world-bridge']) {
    assert.doesNotThrow(() => validatePluginRegistration(plugin(good)), good);
  }
  for (const bad of ['', 'casino', '//evil.example', '/casino//x', '/Casino', '/casino?', '/casino#x']) {
    assert.throws(() => validatePluginRegistration(plugin(bad)), /Invalid contributor plugin/, bad);
  }
});

test('an avatar shows only site files, uploaded pictures and secure links', () => {
  for (const good of ['/assets/avatars/gg-01.jpg', 'https://cdn.example/a.png', 'data:image/webp;base64,AAAA', 'blob:https://openplayers.live/1']) {
    assert.equal(safeImageSource(good), good);
  }
  for (const bad of [undefined, null, '', 'javascript:alert(1)', 'data:text/html;base64,AAAA', 'data:image/svg+xml;base64,AAAA', '//evil.example/a.png', '/\\evil.example/a.png', 'http://evil.example/a.png']) {
    assert.equal(safeImageSource(bad), undefined, String(bad));
  }
});

test('ids are escaped in every request address, so a slash or question mark in one stays part of the id', () => {
  const sources = fs.readdirSync(new URL('../src', import.meta.url), { recursive: true })
    .filter((file) => /\.tsx?$/.test(file))
    .map((file) => [file, fs.readFileSync(path.join(import.meta.dirname, '../src', file), 'utf8')]);
  const raw = sources.flatMap(([file, text]) => [...text.matchAll(/`(?:\/api\/|\$\{ADMIN\}\/)[^`]*`/g)]
    .flatMap(([address]) => [...address.split('?')[0].matchAll(/\/\$\{([^}]*)\}/g)]
      .filter(([, value]) => !value.startsWith('encodeURIComponent(') && !/^(admin|kind|action)\b/.test(value))
      .map(([part]) => `${file}: ${address} (${part})`)));
  assert.deepEqual(raw, []);
});
