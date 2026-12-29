// Run after building with ADMIN_MODERATION=1 node tools/admin-browser-smoke.mjs.
// Set MOBILE=1 for the phone layout. Uses the smoke runner's disposable server.
import assert from 'node:assert/strict';
import path from 'node:path';
import { writeFile } from 'node:fs/promises';

export async function checkModeration({ page, base, api, token, artifacts, waitUntil }) {
  const failures = new Set();

  let heldA;
  const chat = (id) => ({
    contentType: 'application/json',
    body: JSON.stringify({
      tables: ['A', 'B'].map((tableId) => ({ tableId, name: 'Room ' + tableId, count: 1 })),
      messages: [
        {
          id: id === 'A' ? 101 : 102,
          user_id: 42,
          nick: 'Player ' + id,
          channel: 'table:' + id,
          text: 'Test line ' + id,
          canModerate: true,
          created_at: '2026-12-29 12:00:00',
        },
      ],
    }),
  });
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin === base && url.pathname.startsWith('/api/admin/')) {
      const key = url.pathname.slice('/api/admin/'.length);

      if (key === 'chat') {
        const id = url.searchParams.get('tableId');
        if (id === 'A') {
          heldA = request;
          return;
        }
        return request.respond(chat(id || 'All'));
      }
      if (failures.has(key) && request.method() === 'GET') {
        return request.respond({
          status: 503,
          contentType: 'application/json',
          body: '{"error":"Fixture unavailable"}',
        });
      }
    }
    return request.continue();
  });
  const picker = 'select[aria-label="Admin section"]';
  const open = async (key) => {
    await page.select(picker, key);
    await page.waitForFunction((k) => location.hash.endsWith('section=' + k), {}, key);
    await page.waitForNetworkIdle({ idleTime: 350 });
  };
  const click = async (label) => {
    await page.evaluate((text) => {
      const button = [...document.querySelectorAll('.admin-main button')].find((b) =>
        b.innerText.trim().startsWith(text),
      );
      if (!button || button.disabled) throw Error('Unavailable button ' + text);
      button.click();
    }, label);
  };

  const phone = process.env.MOBILE === '1';
  await page.setViewport(
    phone ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 960 },
  );
  await page.goto(base + '/#/admin?section=dashboard');
  await page.waitForSelector(picker);
  if (await page.$('.ls-skip')) await page.click('.ls-skip');
  await page.waitForSelector('.ls-content:not([inert])', { timeout: 20000 });
  await page.waitForNetworkIdle({ idleTime: 400 });

  const post = (route, body, t = token) => api(route, { method: 'POST', token: t, body });
  const player = await post('/api/auth/register', { login: 'roundtwo', nick: 'Tester', password: 'example987' });
  const target = await post('/api/auth/register', { login: 'roundtarget', nick: 'Target', password: 'example987' });
  await post('/api/reports', { targetId: target.user.id, reason: 'Round two' }, player.token);
  const proof = {};
  const capture = async (name) => {
    await page.screenshot({ path: path.join(artifacts, name + '.jpg'), quality: 83 });
    console.log(name, proof[name]);
  };
  await open('reports');
  await page.waitForSelector('.admin-main tbody button');
  failures.add('reports');
  await page.select('select[aria-label="Report status"]', 'resolved');
  await page.waitForSelector('.admin-main .own-notice.err');
  proof.reports = await page.evaluate(() => ({
    status: document.querySelector('[aria-label="Report status"]').value,
    visible: document.querySelector('.admin-main tbody').innerText,
    enabled: [...document.querySelectorAll('.admin-main tbody button:enabled')].map((b) => b.innerText),
  }));
  await capture('reports');
  failures.clear();
  await open('chatmod');
  await page.select('[aria-label="Table"]', 'A');
  await waitUntil(() => heldA, 'No A request');
  await page.select('[aria-label="Table"]', 'B');
  await page.waitForFunction(() => document.querySelector('.admin-main tbody').innerText.includes('Test line B'));
  await heldA.respond(chat('A'));
  await page.waitForNetworkIdle({ idleTime: 400 });
  proof.chat = await page.evaluate(() => ({
    table: document.querySelector('[aria-label="Table"]').value,
    visible: document.querySelector('.admin-main tbody').innerText,
    enabled: [...document.querySelectorAll('.admin-main tbody button:enabled')].map((b) => b.innerText),
  }));
  await capture('chat');
  for (const [section, label] of [
    ['audit', 'Search detail'],
    ['transactions', 'Search login, nick or memo'],
  ]) {
    await open(section);
    const rows = () => page.$eval('.admin-main tbody', (el) => el.innerText);
    const before = await rows();
    assert.ok(before.trim(), section + ' should initially have records');
    failures.add(section);
    await page.type('[aria-label="' + label + '"]', 'unlikelyfixture123');
    await click('Apply');
    await page.waitForNetworkIdle({ idleTime: 400 });
    const after = await rows();
    proof[section] = {
      sameRows: before === after,
      firstRow: after.slice(0, 100),
      exportEnabled: await page.evaluate(() =>
        [...document.querySelectorAll('.admin-main button:enabled')].some((b) => b.innerText.includes('Export')),
      ),
    };
    failures.clear();
    await capture(section);
    await click('Apply');
    await page.waitForSelector('.admin-main tbody .empty-state');

  }
  await open('users');
  await page.type('[aria-label="Search users"]', 'roundtarget');
  await page.waitForFunction(
    () =>
      document.querySelector('.admin-users-table tbody')?.rows.length === 1 &&
      document.querySelector('.admin-users-table tbody').innerText.includes('roundtarget'),
  );
  const exporting = page.waitForResponse((r) => r.url().includes('/api/admin/export/users'));
  await click('⤓ CSV');
  const csv = await exporting;
  const records = await csv.text();
  proof.users = {
    rowsShown: 1,
    endpoint: new URL(csv.url()).pathname + new URL(csv.url()).search,
    rowsExported: records.trim().split('\n').length - 1,
    containsOtherPlayer: records.includes('roundtwo'),
  };
  await capture('users');
  await writeFile(path.join(artifacts, 'proof.json'), JSON.stringify(proof, null, 2));
  assert.deepEqual(proof.reports.enabled, []);
  assert.doesNotMatch(proof.reports.visible, /Round two/);
  assert.equal(proof.chat.table, 'B');
  assert.match(proof.chat.visible, /Test line B/);
  assert.doesNotMatch(proof.chat.visible, /Test line A/);
  for (const section of ['audit', 'transactions']) {
    assert.equal(proof[section].firstRow, '');
    assert.equal(proof[section].exportEnabled, false);
  }
  assert.equal(proof.users.rowsExported, 1);
  assert.equal(proof.users.containsOtherPlayer, false);
  assert.ok(records.includes('roundtarget'));
  const csvUsers = async (query) =>
    (
      await fetch(base + '/api/admin/export/users' + query, {
        headers: { authorization: 'Bearer ' + token },
      })
    ).text();
  assert.match(await csvUsers(''), /roundtwo/);
  assert.doesNotMatch(await csvUsers('?q=roundtarget&status=admin'), /roundtarget/);
}
