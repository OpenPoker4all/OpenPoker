// ADMIN_COMMERCE=1 node tools/admin-browser-smoke.mjs uses a disposable database.
import assert from 'node:assert/strict';
export async function checkCommerce({ page, base, api, token }) {
  const org = (id) => ({
    userId: id,
    login: 'owner' + id,
    nick: 'Owner' + id,
    club: { name: 'Club ' + id },
    billing: { balanceCents: id * 100, feeCreditCents: 0 },
    membership: { active: true },
    counts: { approved: 1 },
    health: { level: 'good', warnings: [] },
  });
  const ov = await api('/api/admin/nervixpay/overview', { token });
  ov.clubEntryOrders = [
    {
      id: 'ORDERAAA',
      user_id: 71,
      organizer_id: 81,
      club_name: 'Club Alpha',
      buyer_nick: 'BuyerAlpha',
      fee_cents: 500,
      effective_status: 'refund_required',
    },
  ];
  const reply = (r, v, status = 200) => r.respond({ status, contentType: 'application/json', body: JSON.stringify(v) });
  let failMarket = false,
    failClubs = true;
  await page.setRequestInterception(true);
  page.on('request', (r) => {
    const u = new URL(r.url()),
      p = u.pathname;
    if (u.origin !== base) return r.abort();
    if (p === '/api/admin/organizers') return reply(r, { organizers: [org(81), org(82)] });
    if (p.endsWith('/organizers/81')) return reply(r, { organizer: org(81) });
    if (
      p.endsWith('/organizers/82') ||
      (failClubs && p.endsWith('/clubs')) ||
      (failMarket && p === '/api/admin/marketplace' && r.method() === 'GET') ||
      (p.endsWith('/nervixpay/overview') && u.search)
    )
      return reply(r, { error: 'Simulated outage' }, 503);
    if (p.endsWith('/nervixpay/overview')) return reply(r, ov);
    return r.continue();
  });
  const settle = () => page.waitForNetworkIdle({ idleTime: 450 });
  const open = async (key) => {
    await page.select('[aria-label="Admin section"]', key);
    await settle();
  };
  const click = async (text) =>
    page.evaluate((t) => {
      const b = [...document.querySelectorAll('button')].find((b) => b.innerText.trim().startsWith(t));
      if (!b) throw Error(t);
      b.click();
    }, text);
  await page.setViewport(
    process.env.MOBILE === '1'
      ? { width: 390, height: 844, isMobile: true, hasTouch: true }
      : { width: 1440, height: 960 },
  );
  await page.goto(base + '/#/admin?section=dashboard');
  await settle();
  if (await page.$('.ls-skip')) await page.click('.ls-skip');
  await settle();

  await open('organizers');
  await page.waitForSelector('.own-detail h3');
  await click('#82');
  await settle();
  const detail = await page.$eval('.own-detail', (e) => e.innerText);
  await open('nervixpay');
  await click('Orders & Reviews');
  assert.match(await page.$eval('.admin-main', (e) => e.innerText), /BuyerAlpha/);
  await page.type('[aria-label="Find a club entry order"]', 'BuyerBeta');
  await click('Find club order');
  await settle();
  const orders = await page.$eval('.admin-main', (e) => e.innerText);
  await open('marketplace');
  const name = await page.$eval('.ma-product h3', (e) => e.innerText);
  failMarket = true;
  page.once('dialog', (d) => d.accept());
  await click('Archive');
  await settle();
  const catalog = await api('/api/admin/marketplace', { token });
  assert.ok(catalog.products.some((x) => x.name === name && x.status === 'archived'));
  const product = await page.$eval('.ma-product', (e) => e.innerText);
  await page.goto(base + '/#/cashier');
  await settle();
  await click('Club credits');
  await settle();
  const cashier = await page.$eval('.cashier-card', (e) => e.innerText);
  console.log({ detail: detail.slice(0, 100), oldOrder: orders.includes('BuyerAlpha'), product, cashier });
  assert.doesNotMatch(detail, /Club 81|Grant \/ Set Days/);
  assert.doesNotMatch(orders, /BuyerAlpha|ORDERAAA/);
  assert.match(product, /Archived/i);
  assert.doesNotMatch(product, /Available|Archive$/);
  assert.match(cashier, /Simulated outage/);
  assert.doesNotMatch(cashier, /Loading clubs/);
  failClubs = false;
  await page.$eval('.cashier-card button', (b) => b.click());
  await settle();
  assert.doesNotMatch(await page.$eval('.cashier-card', (e) => e.innerText), /Simulated outage|Loading clubs/);
}
