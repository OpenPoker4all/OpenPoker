// An action that names what its sender reviewed is sent only to a server of the page's own build.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// The page is a built one. The bundler writes these two values into it; here they are set before the module loads.
const PAGE = { version: '1.4.0', build: '20261221070000' };
globalThis.__APP_VERSION__ = PAGE.version;
globalThis.__APP_BUILD__ = PAGE.build;
const { confirmSameBuild } = await import('../src/lib/versionCheck.ts');

const read = (rel) => fs.readFileSync(new URL(rel, import.meta.url), 'utf8');
const ROLLED_BACK = { version: PAGE.version, build: '20261220040227' };
// What a server answers when it cannot read the version its own bundle was built with.
const UNNAMED = { version: PAGE.version, build: 'dev', time: null };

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
  const { result, asked, replaced } = await onPage({ ...PAGE }, confirmSameBuild);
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

test('a server of this build under another version number is not confirmed', async () => {
  const { result, replaced } = await onPage({ version: '1.3.9', build: PAGE.build }, confirmSameBuild);
  assert.ok(result instanceof Error, 'the action is not sent');
  assert.equal(replaced.length, 1);
});

test('a server that cannot name its own build is not confirmed: the update gate lets it pass, this does not', async () => {
  const { isCurrentVersion } = await import('../src/lib/versionCheck.ts');
  assert.equal(isCurrentVersion(UNNAMED), true, 'the update gate never locks a page on such a server');
  const { result, replaced } = await onPage(UNNAMED, confirmSameBuild);
  assert.ok(result instanceof Error, 'the action is not sent');
  assert.match(result.message, /Nothing was sent/);
  assert.equal(replaced.length, 1, 'the page is replaced by whatever that server serves');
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
