// Missions and OpenPlayers Pass buttons must open their own tab, not the Ocean Level overview.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('the app routes /missions and /openplayers-pass to their Rewards tabs', () => {
  const app = read('src/App.tsx');
  assert.match(app, /case 'missions': return <Rewards initialTab="missions" \/>/);
  // Links saved before the rename from DanGG keep opening the Pass.
  assert.match(app, /case 'dangg-pass':\n\s*case 'openplayers-pass': return <Rewards initialTab="ggpass" \/>/);
});

test('Rewards opens the tab section when a tab is asked for, and Ocean Level otherwise', () => {
  const src = read('src/pages/Rewards.tsx');
  assert.match(src, /useState<'level' \| 'store' \| 'about' \| 'pass'>\(initialTab \? 'pass' : 'level'\)/);
  assert.match(src, /export function Rewards\(\{ initialTab \}: \{ initialTab\?: string \} = \{\}\)/);
  assert.match(src, /<PassMissions initialTab=\{initialTab\} \/>/);
  assert.match(read('src/components/rewards/PassMissions.tsx'), /: 'ggpass'\);/);
});

test('every OpenPlayers Pass button goes to /openplayers-pass and every Missions button to /missions', () => {
  for (const rel of ['src/components/AccountRail.tsx', 'src/components/QuickMenu.tsx']) {
    const src = read(rel);
    assert.doesNotMatch(src, /\/rewards'\)\}>[^<]*OpenPlayers Pass|navigate\('\/rewards'\)\}><span className="ico">⭐/, `${rel} still sends OpenPlayers Pass to /rewards`);
    assert.match(src, /\/openplayers-pass/, `${rel} links OpenPlayers Pass`);
    assert.match(src, /\/missions/, `${rel} links Missions`);
  }
  for (const route of ['openplayers-pass', 'dangg-pass']) {
    assert.match(read('src/components/PageShell.tsx'), new RegExp(`'/${route}': 'OpenPlayers Pass'`));
  }
});
