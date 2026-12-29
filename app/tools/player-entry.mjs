// PLAYER_ENTRY=1 node tools/admin-browser-smoke.mjs after building. Repeat with MOBILE=1.
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { issueSeatTicket } from '../server/typed-tickets.js';

export async function checkPlayerEntry({ page, base, api, token, temporary }) {
  const db = new DatabaseSync(path.join(temporary, 'data', 'ggpoker.db'));
  const mobile = process.env.MOBILE === '1';
  await page.setViewport(
    mobile ? { width: 390, height: 844, isMobile: true, hasTouch: true } : { width: 1440, height: 960 },
  );
  const id = 'ticket-major';
  let failTickets = true,
    failList = false,
    ticketReads = 0;
  await page.setRequestInterception(true);
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.origin !== base) return request.abort();
    const p = url.pathname;
    if (p === '/api/me/tickets') ticketReads++;
    if (
      (p === '/api/account/recovery' && request.method() === 'POST') ||
      (p === '/api/me/tickets' && failTickets) ||
      (p === '/api/tournaments' && failList)
    ) {
      return request.respond({ status: 503, contentType: 'application/json', body: '{"error":"Fixture unavailable"}' });
    }
    return request.continue();
  });
  const settle = () => page.waitForNetworkIdle({ idleTime: 500 });
  const click = (selector) => page.$eval(selector, (button) => button.click());
  try {
    await api('/api/admin/tournaments', {
      token,
      method: 'POST',
      body: {
        id,
        name: 'Ticket Major',
        mode: 'STANDARD',
        buyin: 1000,
        fee: 100,
        gtd: 0,
        start_at: new Date(Date.now() + 3600000).toISOString(),
        status: 'registering',
        max_players: 9,
        starting_stack: 10000,
        blind_speed: 8,
        late_reg: 0,
        play_money: 1,
      },
    });
    await page.goto(base + '/#/login');
    await settle();
    if (await page.$('.ls-skip')) await click('.ls-skip');
    await click(mobile ? '.login2-splash-join' : '[role="tab"]:nth-child(2)');
    await page.type('#login-id', 'entrytester');
    await page.type('#login-nick', 'RiverTester');
    await page.type('#login-password', 'fixturePass827');
    await click('.login2-cta');
    await settle();
    const { uid } = db.prepare("SELECT id uid FROM users WHERE login='entrytester'").get();
    const guidance = await page.$eval('body', (e) => /Account security/.test(e.innerText));
    if (await page.$('.signup-recovery button')) await click('.signup-recovery button');
    await settle();
    if (await page.$('.install-skip')) await click('.install-skip');
    db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=?').run(uid);
    issueSeatTicket(db, { userId: uid, targetTournamentId: id, sourceReference: 'audit-seat' });
    await page.goto(base + '/#/my-page?tab=wallet');
    await page.waitForSelector('.wallet-refresh');
    await settle();
    const warning = await page.$('.wallet [role="alert"]');
    const readsBeforeRefresh = ticketReads;
    failTickets = false;
    await click('.wallet-refresh');
    await settle();
    const details = await page.$('.wallet-ticket-list');
    await page.goto(base + '/#/tournaments?id=' + id);
    await page.waitForSelector('.tl-btn.reg');
    await settle();
    const action = () => page.$eval('.tl-actions', (el) => el.innerText);
    const before = await action();
    failList = true;
    await click('.tl-btn.reg');
    await settle();
    const after = await action();
    const state = () =>
      db.prepare("SELECT state FROM user_tickets WHERE user_id=? AND source_reference='audit-seat'").get(uid).state;
    assert.equal(state(), 'redeemed');
    failList = false;
    await page.reload();
    await page.waitForSelector('.tl-btn.ghost');
    await settle();
    failList = true;
    await click('.tl-btn.ghost');
    await settle();
    const cancelled = await action();
    assert.equal(state(), 'issued');
    assert.equal(
      db.prepare("SELECT count(*) n FROM transactions WHERE user_id=? AND kind='tourney_buyin'").get(uid).n,
      0,
    );
    console.log({ guidance, warning: !!warning, details: !!details, ticketReads, before, after, cancelled });
    assert.ok(guidance && warning && details && ticketReads > readsBeforeRefresh);
    assert.match(before, /seat ticket/i);
    assert.match(after, /Unregister/i);
    assert.doesNotMatch(cancelled, /Unregister/i);
    assert.match(cancelled, /seat ticket/i);
  } finally {
    db.close();
  }
}
