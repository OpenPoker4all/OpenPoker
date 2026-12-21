// An action that names what its sender reviewed is sent only to a server of the page's own build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { confirmSameBuild } from '../src/lib/versionCheck.ts';
import { APP_BUILD, APP_VERSION } from '../src/lib/version.ts';

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const ROLLED_BACK = { version: APP_VERSION, build: '20261220040227' };

/** A page whose server answers the version question with `answer` (null: it does not answer). */
async function onPage(answer, run) {
  const asked = [], replaced = [];
  const before = { fetch: globalThis.fetch, window: globalThis.window };
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (!answer) throw new TypeError('fetch failed');
    return { ok: true, json: async () => answer };
  };
  globalThis.window = { location: { href: 'https://club.example/#/admin', replace: (url) => replaced.push(String(url)) } };
  try { return { result: await run().then(() => 'confirmed', (error) => error), asked, replaced }; }
  finally { globalThis.fetch = before.fetch; globalThis.window = before.window; }
}

test('a server of this build is confirmed and the page stays', async () => {
  const { result, asked, replaced } = await onPage({ version: APP_VERSION, build: APP_BUILD }, confirmSameBuild);
  assert.equal(result, 'confirmed');
  assert.equal(asked.length, 1);
  assert.match(asked[0], /^\/api\/version\?t=\d+$/);
  assert.deepEqual(replaced, []);
});

test('a server of another build is not confirmed, and the page is replaced by that build', async () => {
  const { result, replaced } = await onPage(ROLLED_BACK, confirmSameBuild);
  assert.ok(result instanceof Error, 'the action is not sent');
  assert.match(result.message, /Nothing was sent/);
  assert.equal(replaced.length, 1);
  assert.equal(new URL(replaced[0]).searchParams.get('v'), ROLLED_BACK.build);
});

test('a server that does not answer is not confirmed, and the page stays', async () => {
  const { result, replaced } = await onPage(null, confirmSameBuild);
  assert.ok(result instanceof Error, 'the action is not sent');
  assert.match(result.message, /nothing was sent/);
  assert.deepEqual(replaced, []);
});

test('the two actions that name what was reviewed are sent through the build check, and nothing is sent before it', () => {
  const api = read('../src/lib/api.ts');
  assert.match(api, /export const toSameBuild = <T>\(send: \(\) => Promise<T>\): Promise<T> => \(import\.meta\.env\.DEV \? send\(\) : confirmSameBuild\(\)\.then\(send\)\);/);
  assert.match(api, /cancelTournament: \([^)]*\) => toSameBuild\(\(\) => request</);
  assert.match(read('../src/lib/organizers-api.ts'), /respond: \([^)]*\) => toSameBuild\(\(\) => request</);
});
