// SPDX-License-Identifier: AGPL-3.0-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextAngle, pockets, step } from '../src/lib/rouletteWheel.ts';
import { casinoPluginMeta } from '../src/lib/casinoPlugins.ts';
import { CASINO_MARKETPLACE_PLUGINS } from './casino-marketplace-plugins.js';

test('each consecutive roulette result aligns with the fixed pointer', () => {
  assert.deepEqual([...pockets].sort((a,b) => a-b), Array.from({length:37}, (_,i) => i));
  let angle = 0;
  for (const n of [...pockets, ...pockets.slice().reverse()]) {
    const next = nextAngle(angle,n);
    assert.ok(next > angle);
    const turns = (next + pockets.indexOf(n) * step) / 360;
    assert.ok(Math.abs(turns - Math.round(turns)) < 1e-8);
    angle = next;
  }
  assert.throws(() => nextAngle(angle,37));
});

test('Club launch routes and attribution match the Marketplace', () => {
  for (const p of CASINO_MARKETPLACE_PLUGINS) {
    const { creator, launchPath } = casinoPluginMeta(p.id);
    assert.deepEqual({ creator, launchPath }, {creator:p.creator,launchPath:p.play_path});
  }
});
