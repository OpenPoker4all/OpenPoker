// The welcome card plays the OpenPlayers light-sweep lockup and keeps a still logo for reduced motion.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const APP_DIR = path.resolve(import.meta.dirname, '..');
const SWEEP = path.join(APP_DIR, 'public/assets/brand/openplayers-lockup-sweep.gif');

test('the light-sweep lockup is a looping 1536x384 GIF', () => {
  const bytes = fs.readFileSync(SWEEP);
  assert.equal(bytes.subarray(0, 6).toString('latin1'), 'GIF89a');
  assert.equal(bytes.readUInt16LE(6), 1536);
  assert.equal(bytes.readUInt16LE(8), 384);
  assert.ok(bytes.includes(Buffer.from('NETSCAPE2.0', 'latin1')), 'GIF must loop');
  assert.ok(bytes.length < 1_200_000, 'GIF must stay under 1.2 MB');
});

test('the welcome card shows the sweep and falls back to the still logo for reduced motion', () => {
  const source = fs.readFileSync(path.join(APP_DIR, 'src/components/FirstLaunch.tsx'), 'utf8');
  assert.match(source, /<picture>/);
  assert.match(source, /<source media="\(prefers-reduced-motion: reduce\)" srcSet=\{brand\.logo\}/);
  assert.match(source, /src="\/assets\/brand\/openplayers-lockup-sweep\.gif"/);
  assert.match(source, /alt="OpenPlayers"/);
});
