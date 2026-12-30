// Run after building with ADMIN_FLOOR=1 node tools/admin-browser-smoke.mjs. Repeat with MOBILE=1.
import assert from 'node:assert/strict';
import path from 'node:path';
export async function checkFloor({ page, base, artifacts }) {
  const mobile = process.env.MOBILE === '1';
  await page.setViewport(
    mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 960 },
  );
  const requests = [];
  let unavailable = true;
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = new URL(r.url()),
      p = u.pathname;
    if (u.origin !== base) return r.abort();
    const respond = (obj, status = 200) =>
      r.respond({ status, contentType: 'application/json', body: JSON.stringify(obj) });
    const match = p.match(/^\/api\/admin\/(tables|tournaments)\/([^/]+)\/(live|control)$/);
    if (match) {
      const id = match[2];
      requests.push(id);
      return respond(
        match[3] === 'live'
          ? {
              table: { id, name: 'Table ' + id, chip_economy: 1 },
              live: { running: true, seated: [] },
              reconcile: { escrow: 20000, held: 18500, reconciled: false },
            }
          : {
              tournament: { id, name: 'Event ' + id, status: 'running' },
              room: { running: true, paused: false, flights: [] },
              entrants: [],
            },
      );
    }
    if (p === '/api/admin/closes') {
      requests.push(p + u.search);
      return u.search && unavailable
        ? respond({ error: 'Older page unavailable' }, 503)
        : respond({
            closes: [
              {
                id: u.search ? 30 : 31,
                day: u.search ? '2026-12-19' : '2026-12-20',
                status: 'balanced',
                totals: { balance: { closing: 500000 } },
                gapCount: 0,
                newBookGaps: 0,
              },
            ],
            hasMore: !u.search,
          });
    }
    return r.continue();
  });
  const settle = () => page.waitForNetworkIdle({ idleTime: 450 });
  const open = async (key) => {
    await page.select('[aria-label="Admin section"]', key);
    await settle();
  };
  const click = async (label, index = 0) =>
    page.evaluate(
      (t, i) => {
        const a = [...document.querySelectorAll('.admin-main button')].filter((e) => e.innerText.trim() === t);
        if (!a[i]) throw Error(t + ' count ' + a.length);
        a[i].click();
      },
      label,
      index,
    );
  await page.goto(base + '/#/admin?section=dashboard');
  await settle();
  if (await page.$('.ls-skip')) await page.click('.ls-skip');
  await settle();
  for (const [key, label, placeholder, reason] of [
    ['tables', 'Live', 'Send table', 'Kick audit'],
    ['tournaments', 'Control', 'Broadcast', 'Pause reason'],
  ]) {
    await open(key);
    const input = (s) => '.modal input[placeholder^="' + s + '"]';
    await click(label);
    await page.waitForSelector(input(placeholder));
    await page.type(input(placeholder), 'Only for room A');
    await page.type(input(reason), 'Reason from room A');
    await page.click('.modal .title-icon');
    await settle();
    await click(label, 1);
    await page.waitForSelector(input(placeholder));
    await settle();

    assert.notEqual(requests.at(-2), requests.at(-1));
    const result = await page.$eval('.modal', (e) => ({
      drafts: [...e.querySelectorAll('input')].map((i) => i.value),
      notice: e.querySelector('.own-notice')?.innerText,
      warning: !!e.querySelector('.own-notice.err'),
      clipped: [e, ...e.querySelectorAll('button')]
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return box.left < 0 || box.right > innerWidth;
        })
        .map((el) => el.className),
      bodyOverflow: e.querySelector('.modal-body').scrollWidth - e.querySelector('.modal-body').clientWidth,
    }));
    console.log(key, result);
    await page.screenshot({ path: path.join(artifacts, key + '.jpg') });
    assert.ok(result.drafts.every((v) => v === ''));
    assert.deepEqual(result.clipped, []);
    assert.equal(result.bodyOverflow, 0);
    if (key === 'tables') {
      assert.ok(result.warning);
      for (const expected of ['20,000', '18,500', '1,500']) assert.ok(result.notice.includes(expected));
    }
    await page.click('.modal .title-icon');
    await settle();
  }
  await open('close');
  await click('Older');
  await settle();
  const nav = () =>
    page.evaluate(() =>
      [...document.querySelectorAll('.admin-main button:enabled')]
        .map((e) => e.innerText)
        .filter((t) => ['Newer', 'Older', 'Retry'].includes(t)),
    );
  assert.deepEqual(await nav(), ['Retry']);
  await page.screenshot({ path: path.join(artifacts, 'close.jpg') });
  unavailable = false;
  await click('Retry');
  await settle();
  assert.deepEqual(await nav(), ['Newer']);
  assert.match(await page.$eval('.control-list', (e) => e.innerText), /19/);
  await click('Newer');
  await settle();
  assert.deepEqual(await nav(), ['Older']);
  assert.match(await page.$eval('.control-list', (e) => e.innerText), /20, 2026/);
  console.log('Daily close retry and navigation passed');
}
