// A Club card quotes a cash table's rake. If the table charges more by the time the player
// arrives (the default rake rose and the idle table restarted), the player is not seated at the
// higher rake unasked: they watch, are told why, and take a seat only by choosing to.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quotedRakeFrom, quotedRakeQuery } from '../src/lib/tableRake.ts';
import { rakeAboveQuote } from './cash-rake.js';
import { startServer } from './test-helpers.js';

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
    const after = await sock.next((m) => m.type === 'state', 5000);
    assert.ok(!after.state.players.some((p) => p.isMe), 'the player is not seated at the higher rake');

    sock.send({ type: 'join_table', tableId: TABLE, quotedRake: { percent: rakePercent, cap: rakeCap } });
    await sock.next((m) => m.type === 'state' && m.state.players.some((p) => p.isMe), 10000);
    sock.send({ type: 'leave_table', tableId: TABLE });
    await sock.close();
  } finally {
    await server.stop();
  }
});

test('the table sends the quote once, and shows the notice on arrival and in the buy-in', () => {
  const page = read('pages/TablePage.tsx');
  assert.match(page, /const quotedRake = quotedRakeFrom\(query\);/);
  assert.match(page, /type: 'join_table', tableId, buyin, observe, rejoin, \.\.\.\(quotedRake && !observe \? \{ quotedRake \} : \{\}\)/);
  assert.match(page, /msg\.type === 'rake_notice'\) \{\s*setRakeNotice\(msg\.notice\);\s*toast\(\{ kind: 'info', title: 'The rake changed', body: msg\.notice \}\);/);
  assert.match(page, /<BuyInDialog[^/]*notice=\{rakeNotice\}/);
  assert.match(page, /: rakeNotice\s*\?\s*rakeNotice\s*:\s*'You are observing this table/, 'the watching bar keeps the reason after the notice fades');
  const dialog = read('components/TakeSeat.tsx');
  assert.match(dialog, /\{notice && <p role="alert" className="buyin-notice[^"]*"[^>]*>\{notice\}<\/p>\}/);
  assert.ok(dialog.indexOf('buyin-notice') < dialog.indexOf('aria-label="Buy-in amount"'), 'the notice comes before the amount');
});
