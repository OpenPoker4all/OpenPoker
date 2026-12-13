import test from 'node:test';
import assert from 'node:assert/strict';
import { useSamsungPaint } from '../src/lib/browserColors.ts';

test('only Samsung browser tabs can opt into original-color painting', () => {
  const samsung = 'Mozilla/5.0 (Linux; Android 10; K) SamsungBrowser/30.0 Chrome/143.0.0.0';
  assert.equal(useSamsungPaint(samsung, true, false), true);
  assert.equal(useSamsungPaint(samsung, false, false), false);
  assert.equal(useSamsungPaint(samsung, true, true), false);
  assert.equal(useSamsungPaint('Chrome/143.0.0.0', true, false), false);
});
