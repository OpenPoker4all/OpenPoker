// A Club card quotes a cash table's rake. If the table charges more by the time the player
// arrives (the default rake rose and the idle table restarted), the player is not seated at the
// higher rake unasked: they watch, are told why, and take a seat only by choosing to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { currentRakeNotice, quotedRakeFrom, quotedRakeQuery, shownRakeTerms } from '../src/lib/tableRake.ts';
import { rakeAboveQuote } from './cash-rake.js';
import { sleep, startServer } from './test-helpers.js';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

const read = (file) => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
const TABLE = 'nlh-diamond-01';

test('a Club card links to its table with the rake it showed, and the table reads it back', () => {
  assert.equal(quotedRakeQuery(3, 200), '?rake=3&cap=200');
  assert.equal(quotedRakeQuery(0, 0), '?rake=0&cap=0');
  assert.equal(quotedRakeQuery(5, undefined), '?rake=5&cap=0');
  assert.equal(quotedRakeQuery(undefined, undefined), '');
  assert.equal(quotedRakeQuery(null, 200), '');
  assert.deepEqual(quotedRakeFrom(new URLSearchParams('rake=3&cap=200')), { percent: 3, cap: 200 });
  assert.deepEqual(quotedRakeFrom(new URLSearchParams('rake=5')), { percent: 5, cap: 0 });
  assert.equal(quotedRakeFrom(new URLSearchParams('buyin=100')), null);
  assert.equal(quotedRakeFrom(new URLSearchParams('rake=abc&cap=1')), null);
  assert.equal(quotedRakeFrom(new URLSearchParams('rake=&cap=200')), null, 'a blank rake is no quote, not "no rake"');
  assert.equal(quotedRakeFrom(new URLSearchParams('rake=%20&cap=200')), null);
  assert.deepEqual(quotedRakeFrom(new URLSearchParams('rake=0&cap=0')), { percent: 0, cap: 0 }, 'an explicit no-rake quote stays');
  assert.match(read('pages/ClubCasinoSite.tsx'),
    /navigate\(`\/table\/\$\{encodeURIComponent\(t\.id\)\}\$\{quotedRakeQuery\(t\.rake_percent, t\.rake_cap\)\}`\)/);
});

test('a seat is held back only when the table takes more than the quote', () => {
  const quote = { percent: 3, cap: 200 };
  assert.equal(rakeAboveQuote({ rakePercent: 3, rakeCap: 200 }, quote), null, 'same terms');
  assert.equal(rakeAboveQuote({ rakePercent: 2, rakeCap: 150 }, quote), null, 'lower terms');
  assert.equal(
    rakeAboveQuote({ rakePercent: 5, rakeCap: 300 }, quote),
    'The rake here is now 5%, cap 300. The Club page showed 3%, cap 200. Taking a seat accepts the current rake.',
  );
  assert.match(rakeAboveQuote({ rakePercent: 3, rakeCap: 400 }, quote) ?? '', /now 3%, cap 400\./, 'a higher cap alone counts');
  assert.match(rakeAboveQuote({ rakePercent: 5, rakeCap: 300 }, { percent: 0, cap: 0 }) ?? '', /showed no rake\./);
  assert.equal(rakeAboveQuote({ rakePercent: 5, rakeCap: 300 }, { percent: 5, cap: 0 }), null, 'an uncapped quote is never beaten by a cap');
  for (const bad of [undefined, null, 'cheap', { percent: 'abc', cap: 1 }, { percent: -1, cap: 0 }, { percent: 3, cap: -5 }]) {
    assert.equal(rakeAboveQuote({ rakePercent: 5, rakeCap: 300 }, bad), null, `an unreadable quote: ${JSON.stringify(bad)}`);
  }
  assert.equal(rakeAboveQuote({}, quote), null, 'a table without cash rake');
  assert.equal(
    rakeAboveQuote({ rakePercent: 5, rakeCap: 300 }, { percent: 3, cap: 200, from: 'table' }),
    'The rake changed again and is now 5%, cap 300. You were shown 3%, cap 200. Taking a seat accepts the current rake.',
    'a confirmation the table refuses names the terms the player was shown',
  );
});

test('a rake notice stays only while it describes the live table, and a seat request carries what was shown', () => {
  const notice = { text: 'The rake here is now 5%, cap 300.', percent: 5, cap: 300 };
  assert.equal(currentRakeNotice(null, { rakePercent: 5, rakeCap: 300 }), null);
  assert.equal(currentRakeNotice(notice, null), notice, 'kept until the table state arrives');
  assert.equal(currentRakeNotice(notice, { rakePercent: 5, rakeCap: 300 }), notice);
  assert.equal(currentRakeNotice(notice, { rakePercent: 6, rakeCap: 300 }), null, 'a replaced table makes it stale');
  assert.equal(currentRakeNotice(notice, { rakePercent: 5, rakeCap: 400 }), null);
  const card = { percent: 3, cap: 200 };
  assert.deepEqual(shownRakeTerms(notice, card), { percent: 5, cap: 300, from: 'table' }, 'the notice the player accepted');
  assert.deepEqual(shownRakeTerms(null, card), card, 'otherwise the Club card quote');
  assert.equal(shownRakeTerms(null, null), null, 'a table opened without a quote sends none');
});

test('joining with a lower quote watches and explains; a matching quote seats', { timeout: 60000 }, async () => {
  const server = await startServer();
  try {
    const token = await server.login('DansiDanutz', 'ggpoker');
    const sock = server.socket(token);
    await sock.opened;
    sock.send({ type: 'join_table', tableId: TABLE, observe: true });
    const watched = await sock.next((m) => m.type === 'state' && m.state.rakePercent != null, 10000);
    const { rakePercent, rakeCap } = watched.state;
    assert.ok(rakePercent > 0 && rakeCap > 0, 'the table takes rake');

    sock.send({ type: 'join_table', tableId: TABLE, quotedRake: { percent: rakePercent - 1, cap: rakeCap } });
    const notice = await sock.nextType('rake_notice');
    assert.equal(notice.tableId, TABLE);
    assert.match(notice.notice, new RegExp(`now ${rakePercent}%, cap ${rakeCap}\\. The Club page showed ${rakePercent - 1}%`));
    assert.deepEqual([notice.rakePercent, notice.rakeCap], [rakePercent, rakeCap], 'the notice names the terms it describes');
    const after = await sock.next((m) => m.type === 'state', 5000);
    assert.ok(!after.state.players.some((p) => p.isMe), 'the player is not seated at the higher rake');

    // A buy-in confirmation carries the terms the dialog showed. If the table takes more, it is refused.
    sock.send({ type: 'join_table', tableId: TABLE, buyin: watched.state.minBuyin, quotedRake: { percent: rakePercent - 1, cap: rakeCap, from: 'table' } });
    const again = await sock.nextType('rake_notice');
    assert.match(again.notice, new RegExp(`^The rake changed again and is now ${rakePercent}%`));
    const refused = await sock.next((m) => m.type === 'state', 5000);
    assert.ok(!refused.state.players.some((p) => p.isMe), 'a refused confirmation takes no seat');

    // A reconnect whose seat is gone watches, and still checks the quote against this table.
    sock.send({ type: 'join_table', tableId: TABLE, rejoin: true, quotedRake: { percent: rakePercent - 1, cap: rakeCap } });
    const refreshed = await sock.nextType('rake_notice');
    assert.match(refreshed.notice, /The Club page showed/);
    assert.deepEqual([refreshed.rakePercent, refreshed.rakeCap], [rakePercent, rakeCap]);

    sock.send({ type: 'join_table', tableId: TABLE, quotedRake: { percent: rakePercent, cap: rakeCap } });
    await sock.next((m) => m.type === 'state' && m.state.players.some((p) => p.isMe), 10000);
    sock.send({ type: 'leave_table', tableId: TABLE });
    await sock.close();
  } finally {
    await server.stop();
  }
});

test('the table sends the quote with every seat request, and shows only a current notice', () => {
  const page = read('pages/TablePage.tsx');
  assert.match(page, /const quotedRake = quotedRakeFrom\(query\);/);
  assert.match(page, /type: 'join_table', tableId, buyin, observe: watching, rejoin, \.\.\.\(quotedRake && !watching \? \{ quotedRake \} : \{\}\)/);
  assert.match(page, /msg\.type === 'rake_notice'\) \{[^}]*setRakeNotice\(\{ text: msg\.notice, percent: Number\(msg\.rakePercent\), cap: Number\(msg\.rakeCap\) \|\| 0 \}\)/);
  assert.match(page, /const shownNotice = currentRakeNotice\(rakeNotice, state\);/);
  assert.match(page, /const seatTerms = \(\) => \{\s*const terms = shownRakeTerms\(shownNotice, quotedRake\);/);
  assert.match(page, /const sitIn = \(\) => \{\s*send\(\{ type: 'join_table'[^;]*\.\.\.seatTerms\(\) \}\);/, 'the bottom-bar seat carries the terms');
  assert.match(page, /onBuyIn=\{\(amount\) => \{ send\(\{ type: 'join_table'[^;]*\.\.\.seatTerms\(\) \}\);/, 'the buy-in confirmation carries the terms');
  assert.match(page, /<BuyInDialog[^/]*notice=\{shownNotice\?\.text\}/);
  assert.match(page, /: shownNotice\s*\?\s*shownNotice\.text\s*:\s*seatsHeld \? 'The remaining seats are reserved\.' : 'You are observing this table/, 'the watching bar keeps the reason after the notice fades');
  const dialog = read('components/TakeSeat.tsx');
  assert.match(dialog, /\{notice && <p role="alert" className="buyin-notice[^"]*"[^>]*>\{notice\}<\/p>\}/);
  assert.ok(dialog.indexOf('buyin-notice') < dialog.indexOf('aria-label="Buy-in amount"'), 'the notice comes before the amount');
});

test('a player who queued from a Club card is held to its quote when the offered seat opens from the plain link', { timeout: 90000 }, async () => {
  const WAIT_TABLE = 'rq-heads-up';
  const PASSWORD = 'disposable-quote-pass';
  const srv = await startServer();
  const sockets = [];
  let again = null;
  try {
    const admin = await srv.login('admin', 'admin123');
    assert.equal((await srv.post('/api/admin/settings', { token: admin, body: { rake_percent: 3, rake_cap: 200 } })).status, 200);
    const created = await srv.post('/api/admin/tables', {
      token: admin,
      body: { id: WAIT_TABLE, name: 'Quote Heads-Up', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 },
    });
    assert.equal(created.status, 200);
    const register = async (login) => {
      const res = await srv.post('/api/auth/register', { body: { login, nick: `Nick ${login}`, password: PASSWORD } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return { login, token: res.data.token, id: res.data.user.id };
    };
    const [b, c] = [await register('rq_b'), await register('rq_c')];

    // B sits and a bot takes the other chair; while the bot holds live cards, C waits in line.
    const bSock = srv.socket(b.token);
    await bSock.opened;
    sockets.push(bSock);
    bSock.send({ type: 'join_table', tableId: WAIT_TABLE, buyin: 2000 });
    const live = await bSock.next((m) => m.type === 'state' && m.state.id === WAIT_TABLE && m.state.actor === b.id && m.state.street === 'preflop', 10000);
    assert.deepEqual([live.state.rakePercent, live.state.rakeCap], [3, 200]);
    const cSock = srv.socket(c.token);
    await cSock.opened;
    sockets.push(cSock);
    cSock.send({ type: 'join_table', tableId: WAIT_TABLE, buyin: 2000, quotedRake: { percent: 3, cap: 200 } });
    assert.equal((await cSock.nextType('waitlist')).position, 1, 'the Club card quoted 3%, the table takes 3%: C queues');

    // The default rake rises and the server restarts: the table comes back at 5%, and C still waits.
    // The server stops while C is still connected (a dropped socket on a running server leaves the queue).
    assert.equal((await srv.post('/api/admin/settings', { token: admin, body: { rake_percent: 5 } })).status, 200);
    await srv.stop('SIGTERM');
    await Promise.all(sockets.splice(0).map((s) => s.close()));
    const saved = () => {
      const store = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
      try {
        return JSON.parse(store.prepare('SELECT state FROM waitlist_state WHERE id = 1').get().state);
      } finally {
        store.close();
      }
    };
    const queueKey = `t:${WAIT_TABLE}`;
    const before = saved();
    assert.deepEqual(before.queues[queueKey], [c.id], 'C still waits');
    assert.deepEqual(before.quotes[queueKey], { [c.id]: { percent: 3, cap: 200 } }, 'the quote is saved with the place, in the same row');

    again = await startServer({ dataDir: srv.dataDir });
    const token = await again.login(c.login, PASSWORD);
    const sock = again.socket(token);
    await sock.opened;
    sockets.push(sock);
    // The tab reconnects with no quote of its own: it watches, and the kept quote explains the new rake.
    sock.send({ type: 'join_table', tableId: WAIT_TABLE, buyin: 2000, rejoin: true });
    const reconnectNotice = await sock.nextType('rake_notice');
    assert.match(reconnectNotice.notice, /now 5%, cap 200\. The Club page showed 3%, cap 200\./);
    // The seat offer opens the plain table link, with no quote: the one C queued with stands in.
    sock.send({ type: 'join_table', tableId: WAIT_TABLE, buyin: 2000 });
    const notice = await sock.nextType('rake_notice');
    assert.match(notice.notice, /now 5%, cap 200\. The Club page showed 3%, cap 200\./);
    const watching = await sock.next((m) => m.type === 'state' && m.state.id === WAIT_TABLE, 5000);
    assert.ok(!watching.state.players.some((p) => p.isMe), 'C is not seated at the higher rake');

    // Confirming the terms the notice showed seats C, and the kept quote goes with the wait.
    sock.send({ type: 'join_table', tableId: WAIT_TABLE, buyin: 2000, quotedRake: { percent: 5, cap: 200, from: 'table' } });
    await sock.next((m) => m.type === 'state' && m.state.id === WAIT_TABLE && m.state.players.some((p) => p.isMe), 10000);
    sock.send({ type: 'leave_table', tableId: WAIT_TABLE });
    await again.stop('SIGTERM');
    assert.deepEqual(saved().quotes, {}, 'a seated player keeps no quote');
  } finally {
    await Promise.all(sockets.map((s) => s.close()));
    await again?.stop();
    await srv.stop();
  }
});

test('closing one tab keeps the queue place and its quote while another tab has the table open', { timeout: 90000 }, async () => {
  const TWO_TABS = 'rq-two-tabs';
  const srv = await startServer({ env: { GGPOKER_DISCONNECT_GRACE_MS: '350' } });
  const sockets = [];
  const open = async (token) => {
    const sock = srv.socket(token);
    await sock.opened;
    sockets.push(sock);
    return sock;
  };
  try {
    const admin = await srv.login('admin', 'admin123');
    assert.equal((await srv.post('/api/admin/settings', { token: admin, body: { rake_percent: 3, rake_cap: 200 } })).status, 200);
    const created = await srv.post('/api/admin/tables', {
      token: admin,
      body: { id: TWO_TABS, name: 'Two Tabs Heads-Up', game: 'holdem', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 4000, seats: 2, sort: 0 },
    });
    assert.equal(created.status, 200);
    const register = async (login) => {
      const res = await srv.post('/api/auth/register', { body: { login, nick: `Nick ${login}`, password: 'disposable-quote-pass' } });
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return { token: res.data.token, id: res.data.user.id };
    };
    const [b, c] = [await register('rq_tabs_b'), await register('rq_tabs_c')];
    const bSock = await open(b.token);
    bSock.send({ type: 'join_table', tableId: TWO_TABS, buyin: 2000 });
    await bSock.next((m) => m.type === 'state' && m.state.id === TWO_TABS && m.state.actor === b.id && m.state.street === 'preflop', 10000);

    // C queues from a Club card in one tab, then opens the table in a second tab.
    const tabA = await open(c.token);
    tabA.send({ type: 'join_table', tableId: TWO_TABS, buyin: 2000, quotedRake: { percent: 3, cap: 200 } });
    assert.equal((await tabA.nextType('waitlist')).position, 1);
    const tabB = await open(c.token);
    tabB.send({ type: 'join_table', tableId: TWO_TABS, observe: true });
    await tabB.next((m) => m.type === 'joined' && m.tableId === TWO_TABS);

    const waiting = async () => (await srv.get('/api/waitlists/me', { token: c.token })).data.queues
      .some((q) => q.queueKey === `t:${TWO_TABS}`);
    const quoted = () => {
      const store = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
      try {
        return JSON.parse(store.prepare('SELECT state FROM waitlist_state WHERE id = 1').get().state).quotes[`t:${TWO_TABS}`]?.[c.id] ?? null;
      } finally {
        store.close();
      }
    };
    // Tab A leaves the table page, then closes: tab B still shows the table.
    tabA.send({ type: 'leave_table', tableId: TWO_TABS });
    await sleep(300);
    assert.equal(await waiting(), true, 'leaving the page in one tab keeps the place');
    await tabA.close();
    await sleep(500);
    assert.equal(await waiting(), true, 'the second tab keeps the place');
    assert.deepEqual(quoted(), { percent: 3, cap: 200 }, 'and the quote with it');

    // Closing the last tab releases the position and quote after the reconnect grace period.
    await tabB.close();
    let still = true;
    for (let i = 0; i < 30 && still; i += 1) {
      still = await waiting();
      if (still) await sleep(100);
    }
    assert.equal(still, false);
    assert.equal(quoted(), null);
  } finally {
    await Promise.all(sockets.map((s) => s.close()));
    await srv.stop();
  }
});

test('the server keeps a queued player\'s quote for the seat they are offered', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /const shownQuote = msg\.quotedRake \?\? quoteFor\(waitState, msg\.tableId, u\.id\);/);
  assert.match(server, /const rakeHold = shownQuote && !table\.spin \? rakeNoticeFor\(table, shownQuote\) : null;/);
  assert.match(server, /const reconnectQuote = msg\.quotedRake \?\? quoteFor\(waitState, msg\.tableId, u\.id\);/, 'a reconnect checks the kept quote too');
  assert.match(server, /queued = waitlistJoin\(msg\.tableId, u\.id, table\.spin \? null : msg\.quotedRake\);/);
  assert.match(server, /commitWaitlist\(res\.status === 'queued' && quote \? withQuote\(res\.state, tableId, userId, quote\) : res\.state\);/,
    'the place and its quote are one change, saved in one write before the player is told');
  assert.match(server, /const next = keepWaitingQuotes\(change\);/, 'a quote goes once its player stops waiting');
  assert.match(server, /else if \(!hasLiveSocket\(entry, ws\.userId\)\) \{[^}]*entry\.waitingDisconnects/, 'only losing the last tab starts the wait-list grace period');
  const http = readFileSync(new URL('./waitlist-http.js', import.meta.url), 'utf8');
  assert.equal((http.match(/if \(!saved\(res, \(\) => /g) || []).length, 4, 'every HTTP join and leave is answered only once saved');
  assert.match(server, /\} else if \(!hadSeat && !hasLiveSocket\(entry, ws\.userId\)\) \{\n[^\n]*\n\s*waitlistLeave\(msg\.tableId, ws\.userId\);/, 'and only the last page leaving it');
  assert.ok(/stopHeartbeat\(\);\n[^\n]*\n\s*try \{ saveWaitlist\(db, waitState\); \}/.test(server), 'a shutdown dates the saved wait list');
  assert.ok(server.indexOf('const rakeHold = shownQuote') < server.indexOf('const held = heldSeatFor(msg.tableId, u.id);'),
    'the quote is checked before the held seat is taken, so a refused seat stays held');
});
