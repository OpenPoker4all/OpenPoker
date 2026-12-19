// SPDX-License-Identifier: AGPL-3.0-only
// Messages: every message can be reached, a new reply is never cut off, and only what is shown is marked read.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { DM_THREAD_LIMIT, listDirectThreads, markDirectRead, parseBeforeParam, parseReadRange, readDirectThread } from './direct-messages.js';
import { EMPTY_DM_THREAD, withEarlierPage, withNewestPage } from '../src/lib/dmThread.ts';
import { EMPTY_DM_INBOX, withNewestConversations, withOlderConversations } from '../src/lib/dmInbox.ts';

const ME = 7;
const PEER = 1;
const OTHER = 9;

function makeDb(t) {
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT);
    CREATE TABLE direct_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now')), read_at TEXT);
    INSERT INTO users (id, nick) VALUES (7, 'Ana'), (1, 'Owner'), (9, 'Bo');
  `);
  return db;
}

const send = (db, from, to, body) => db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?, ?, ?)').run(from, to, body);
const unreadBodies = (db) => db.prepare('SELECT body FROM direct_messages WHERE to_id = ? AND read_at IS NULL ORDER BY id').all(ME).map((m) => m.body);

test('a long conversation opens on its newest messages, oldest first', (t) => {
  const db = makeDb(t);
  const extra = 5;
  for (let i = 1; i <= DM_THREAD_LIMIT + extra; i += 1) send(db, i % 2 ? PEER : ME, i % 2 ? ME : PEER, `message ${i}`);
  send(db, OTHER, ME, 'from someone else');

  const page = readDirectThread(db, ME, PEER);
  assert.equal(page.messages.length, DM_THREAD_LIMIT);
  assert.equal(page.messages.at(-1).body, `message ${DM_THREAD_LIMIT + extra}`, 'the newest message, such as a support reply, is shown');
  assert.equal(page.messages[0].body, `message ${extra + 1}`);
  assert.equal(page.hasEarlier, true);
  assert.ok(page.messages.every((m, i) => i === 0 || m.id > page.messages[i - 1].id), 'read in order');
  assert.ok(page.messages.every((m) => m.body !== 'from someone else'), 'only this conversation');
  assert.equal(page.messages.at(-1).from_nick, 'Owner');
});

test('a conversation mostly one way still pages in order, each direction read one page at a time', (t) => {
  const db = makeDb(t);
  send(db, PEER, ME, 'first from peer');
  for (let i = 1; i <= 250; i += 1) send(db, ME, PEER, `mine ${i}`);
  send(db, PEER, ME, 'second from peer');
  for (let i = 251; i <= 260; i += 1) send(db, ME, PEER, `mine ${i}`);
  send(db, OTHER, ME, 'from someone else');

  const newest = readDirectThread(db, ME, PEER);
  const earlier = readDirectThread(db, ME, PEER, { before: newest.messages[0].id });
  const all = [...earlier.messages, ...newest.messages];
  assert.equal(newest.messages.length, DM_THREAD_LIMIT);
  assert.ok(newest.messages.some((m) => m.body === 'second from peer'));
  assert.deepEqual([all.length, new Set(all.map((m) => m.id)).size], [262, 262], 'every message once');
  assert.ok(all.every((m, i) => i === 0 || m.id > all[i - 1].id), 'in order across the pages');
  assert.deepEqual([all[0].body, earlier.hasEarlier], ['first from peer', false]);
  const source = readFileSync(new URL('./direct-messages.js', import.meta.url), 'utf8');
  assert.equal((source.match(/AND id < \? ORDER BY id DESC LIMIT \?\)/g) || []).length, 2,
    'each direction is limited to one page before the two are merged');
});

test('a message to yourself is read once, not once for each direction', (t) => {
  const db = makeDb(t);
  send(db, ME, ME, 'a note to self');
  send(db, ME, PEER, 'to the peer');
  const page = readDirectThread(db, ME, ME);
  assert.deepEqual(page.messages.map((m) => m.body), ['a note to self']);
  assert.equal(page.hasEarlier, false);
});

test('earlier pages reach every message, and reading marks nothing until the app shows it', (t) => {
  const db = makeDb(t);
  for (let i = 1; i <= DM_THREAD_LIMIT + 3; i += 1) send(db, PEER, ME, `message ${i}`);
  send(db, OTHER, ME, 'from someone else');

  const newest = readDirectThread(db, ME, PEER);
  assert.equal(unreadBodies(db).length, DM_THREAD_LIMIT + 4, 'a page on its way is not yet read');
  const shown = { oldest: newest.messages[0].id, newest: newest.messages.at(-1).id };
  assert.equal(markDirectRead(db, ME, PEER, shown), DM_THREAD_LIMIT, 'the app marks what it shows');
  assert.deepEqual(unreadBodies(db), ['message 1', 'message 2', 'message 3', 'from someone else'], 'older unread stay unread until shown');

  const earlier = readDirectThread(db, ME, PEER, { before: newest.messages[0].id });
  assert.deepEqual(earlier.messages.map((m) => m.body), ['message 1', 'message 2', 'message 3']);
  assert.equal(earlier.hasEarlier, false);
  assert.equal(unreadBodies(db).length, 4, 'a dropped earlier page leaves its messages unread');
  markDirectRead(db, ME, PEER, { oldest: earlier.messages[0].id, newest: earlier.messages.at(-1).id });
  assert.deepEqual(unreadBodies(db), ['from someone else'], 'showing the earlier page acknowledges it');
});

test('a read mark covers only messages from that person to the reader', (t) => {
  const db = makeDb(t);
  send(db, PEER, ME, 'to me');
  send(db, OTHER, ME, 'from someone else');
  send(db, PEER, OTHER, 'not to me');
  assert.equal(markDirectRead(db, ME, PEER, { oldest: 1, newest: 3 }), 1);
  assert.deepEqual(unreadBodies(db), ['from someone else']);
  assert.equal(db.prepare('SELECT read_at FROM direct_messages WHERE body = ?').get('not to me').read_at, null);
  assert.deepEqual(parseReadRange({ oldest: 2, newest: 5 }), { oldest: 2, newest: 5 });
  for (const bad of [{}, { oldest: 5, newest: 2 }, { oldest: 0, newest: 1 }, { oldest: 1.5, newest: 2 }, { oldest: '1', newest: 'x' }]) {
    assert.ok(parseReadRange(bad).error, JSON.stringify(bad));
  }
});

test('an empty conversation is empty and marks nothing', (t) => {
  const db = makeDb(t);
  send(db, OTHER, ME, 'from someone else');
  assert.deepEqual(readDirectThread(db, ME, PEER), { messages: [], hasEarlier: false });
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM direct_messages WHERE read_at IS NOT NULL').get().n, 0);
});

test('the conversation list counts every unread message, however old', (t) => {
  const db = makeDb(t);
  send(db, OTHER, ME, 'old unread from Bo');
  for (let i = 1; i <= DM_THREAD_LIMIT + 10; i += 1) send(db, PEER, ME, `message ${i}`);
  send(db, ME, PEER, 'my reply');

  const { threads, olderBefore } = listDirectThreads(db, ME);
  assert.deepEqual(threads.map((x) => [x.peer_id, x.nick, x.last, x.unread]), [
    [PEER, 'Owner', 'my reply', DM_THREAD_LIMIT + 10],
    [OTHER, 'Bo', 'old unread from Bo', 1],
  ], 'newest conversation first; a conversation outside the last 200 messages is still listed');
  assert.equal(olderBefore, null, 'every conversation is shown');
});

function manyPeers(db, count) {
  for (let peer = 100; peer < 100 + count; peer += 1) {
    db.prepare('INSERT INTO users (id, nick) VALUES (?, ?)').run(peer, `p${peer}`);
    send(db, peer, ME, `hello from p${peer}`);
  }
  db.prepare('UPDATE direct_messages SET read_at = datetime(\'now\') WHERE to_id = ?').run(ME);
}

test('older conversations load a page at a time until every one is reached', (t) => {
  const db = makeDb(t);
  manyPeers(db, 7);
  send(db, 101, ME, 'p101 again, unread'); // an old conversation with something new comes to the top

  const reached = [];
  let page = listDirectThreads(db, ME, { limit: 3 });
  assert.deepEqual(page.threads.map((x) => x.peer_id), [101, 106, 105]);
  reached.push(...page.threads.map((x) => x.peer_id));
  while (page.olderBefore !== null) {
    page = listDirectThreads(db, ME, { before: page.olderBefore, limit: 3 });
    reached.push(...page.threads.map((x) => x.peer_id));
  }
  assert.deepEqual(reached, [101, 106, 105, 104, 103, 102, 100], 'each conversation once, newest first');
});

test('the newest page also holds every unread conversation beyond it', (t) => {
  const db = makeDb(t);
  manyPeers(db, 6);
  db.prepare('UPDATE direct_messages SET read_at = NULL WHERE from_id = 100').run();

  const first = listDirectThreads(db, ME, { limit: 2 });
  assert.deepEqual(first.threads.map((x) => [x.peer_id, x.unread]), [[105, 0], [104, 0], [100, 1]]);
  assert.equal(first.olderBefore, first.threads[1].last_id, 'the next page starts after the newest two, not after the unread one');
  const older = listDirectThreads(db, ME, { before: first.olderBefore, limit: 10 });
  assert.deepEqual(older.threads.map((x) => x.peer_id), [103, 102, 101, 100]);
  assert.equal(older.olderBefore, null);
});

test('My Page keeps loaded conversations and drops a page asked for a list that has changed', () => {
  const row = (peer, lastId, unread = 0) => ({ peer_id: peer, last_id: lastId, unread });
  const first = withNewestConversations(EMPTY_DM_INBOX, { threads: [row(1, 90), row(2, 80)], olderBefore: 80 });
  assert.deepEqual(first, { threads: [row(1, 90), row(2, 80)], olderBefore: 80, olderLoaded: false });

  const withOlder = withOlderConversations(first, { threads: [row(3, 70, 2), row(4, 60)], olderBefore: 60 }, 80);
  assert.deepEqual(withOlder.threads.map((x) => x.peer_id), [1, 2, 3, 4]);
  assert.equal(withOlder.olderBefore, 60);

  const refreshed = withNewestConversations(withOlder, { threads: [row(5, 95, 1), row(1, 90)], olderBefore: 90 });
  assert.deepEqual(refreshed.threads.map((x) => [x.peer_id, x.unread]), [[5, 1], [1, 0], [2, 0], [3, 0], [4, 0]],
    'rows that left the newest page stay, and a row it no longer holds has nothing unread');
  assert.equal(refreshed.olderBefore, 60, 'the next older page still starts where the reader stopped');

  const moved = withNewestConversations(first, { threads: [row(5, 95), row(1, 90)], olderBefore: 90 });
  assert.equal(withOlderConversations(moved, { threads: [row(3, 70)], olderBefore: null }, 80), moved,
    'a page asked for before the list changed is dropped, so no conversation falls between pages');
});

test('the before value is a positive message id or nothing', () => {
  assert.deepEqual(parseBeforeParam(null), { before: null });
  assert.deepEqual(parseBeforeParam('42'), { before: 42 });
  for (const bad of ['', '0', '-3', '1.5', 'abc']) assert.ok(parseBeforeParam(bad).error, bad);
});

test('the open conversation keeps the earlier pages the reader loaded', () => {
  const m = (id) => ({ id, body: `m${id}` });
  const opened = withNewestPage(EMPTY_DM_THREAD, { messages: [m(5), m(6)], hasEarlier: true });
  assert.deepEqual(opened, { messages: [m(5), m(6)], hasEarlier: true });
  const withOlder = withEarlierPage(opened, { messages: [m(3), m(4)], hasEarlier: false }, 5);
  assert.deepEqual(withOlder.messages.map((x) => x.id), [3, 4, 5, 6]);
  assert.equal(withOlder.hasEarlier, false);
  const refreshed = withNewestPage(withOlder, { messages: [m(5), m(6), m(7)], hasEarlier: true });
  assert.deepEqual(refreshed.messages.map((x) => x.id), [3, 4, 5, 6, 7], 'a new message does not drop the earlier pages');
  assert.equal(refreshed.hasEarlier, false, 'nothing older is left to load');
  assert.equal(withEarlierPage(refreshed, { messages: [m(1), m(2)], hasEarlier: false }, 5), refreshed,
    'an earlier page asked for a view that has changed since is dropped');
});

test('a late newest page never hides newer messages or a gap', () => {
  const m = (id) => ({ id, body: `m${id}` });
  const view = { messages: [m(5), m(6), m(7), m(8)], hasEarlier: false };
  assert.equal(withNewestPage(view, { messages: [m(5), m(6), m(7)], hasEarlier: false }), view,
    'a page that settles after a newer one changes nothing, so message 8 stays');

  const first = { messages: [m(1), m(2)], hasEarlier: false };
  const after = withNewestPage(first, { messages: [m(4), m(5)], hasEarlier: true });
  assert.deepEqual(after, { messages: [m(4), m(5)], hasEarlier: true },
    'a page with no overlap replaces the view, so message 3 stays reachable through Show earlier messages');
});

test('a refresh that stops short of the shown conversations starts the list again from it', () => {
  const row = (peer, lastId) => ({ peer_id: peer, last_id: lastId, unread: 0 });
  const all = withOlderConversations(
    withNewestConversations(EMPTY_DM_INBOX, { threads: [row(1, 90), row(2, 80)], olderBefore: 80 }),
    { threads: [row(3, 70)], olderBefore: null }, 80);
  assert.deepEqual([all.threads.length, all.olderBefore], [3, null], 'everything shown');

  // Two new conversations, but the page holds one, so a conversation may sit between it and what is shown.
  const short = withNewestConversations(all, { threads: [row(9, 120)], olderBefore: 120 });
  assert.deepEqual(short, { threads: [row(9, 120)], olderBefore: 120, olderLoaded: false });

  const reaching = withNewestConversations(all, { threads: [row(9, 120), row(1, 90)], olderBefore: 90 });
  assert.deepEqual(reaching.threads.map((x) => x.peer_id), [9, 1, 2, 3], 'a page that reaches the shown rows merges');
  assert.equal(reaching.olderBefore, null);
  assert.deepEqual(withNewestConversations(all, { threads: [row(9, 120)], olderBefore: null }).threads.map((x) => x.peer_id), [9],
    'a complete page is the whole list');
});

test('the Messages routes use the paged helpers, and My Page offers earlier messages', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /import \{ listDirectThreads, markDirectRead, parseBeforeParam, parseReadRange, readDirectThread \} from '\.\/direct-messages\.js';/);
  assert.match(server, /listDirectThreads\(db, u\.id, \{ before: page\.before \}\)/);
  assert.match(server, /readDirectThread\(db, u\.id, peer, \{ before: page\.before \}\)/);
  assert.doesNotMatch(server, /ORDER BY m\.id ASC LIMIT 200/, 'the oldest-200 query is gone');
  const page = readFileSync(new URL('../src/pages/MyPage.tsx', import.meta.url), 'utf8');
  assert.match(page, /Show earlier messages/);
  assert.match(page, /alignSelf: 'center', flexShrink: 0/, 'the button keeps its height inside the scrolling conversation');
  assert.match(page, /api\.messageThread\(peerId, first\.id\)/);
  assert.match(page, /withEarlierPage\(view, toDmThread\(r\), first\.id\)/);
  assert.match(page, /setDmView\(\(view\) => withNewestPage\(view, toDmThread\(r\)\)\);\n    \} catch \{ return; \/\* keep any newer view a live message already loaded \*\/ \}\n    \/\/ Refreshed even when nothing needs marking: messages read elsewhere clear a stale count\.\n    loadDms\(\);/,
    'the opening page merges, a failed one keeps a newer view, and a good one refreshes the counts');
  assert.match(page, /api\.markMessagesRead\(peerId, Math\.min\(\.\.\.shown\), Math\.max\(\.\.\.shown\)\)/, 'messages are marked read once shown');
  // Shown means on screen: the Messages pane, Direct messages open, past the phone hub, and the page visible.
  assert.match(page, /const dmOnScreen = tab === 'messages' && dmsOpen && !\(isPhone && hub\) && pageVisible;/);
  assert.match(page, /if \(peerId === null \|\| !dmOnScreen\) return;/);
  assert.match(page, /\}, \[dmView, dmOnScreen, dmReadRetry\]\);/, 'the check runs again when the conversation comes on screen');
  assert.match(page, /<details className="msgs-dms" open=\{dmsOpen\} onToggle=\{\(e\) => setDmsOpen\(e\.currentTarget\.open\)\}>/);
  // A failed mark is tried again, a bounded number of times, and never for a conversation left or a page closed.
  assert.match(page, /if \(dmReadFailures\.current >= DM_READ_RETRY_LIMIT\) return;/);
  assert.match(page, /dmReadTimer\.current = window\.setTimeout\(\(\) => setDmReadRetry\(\(n\) => n \+ 1\), DM_READ_RETRY_MS \* dmReadFailures\.current\);/);
  assert.match(page, /resetDmReadRetry\(\);\n.*\n    setDmPeer\(\{ \.\.\.peer, peer_id: peerId \}\);/, 'opening a conversation cancels a pending retry');
  // A friend card's person (id) and an inbox row (peer_id) match live messages the same way.
  assert.match(page, /const peerId = Number\(dmPeer\?\.peer_id\);\n        if \(dmPeer && Number\(detail\.from_id\) === peerId\) \{/);
  // Every new message refreshes the list, even from someone not open or not loaded yet.
  assert.match(page, /if \(detail\.type === 'dm'\) \{[\s\S]{0,420}?\n        \}\n        \/\/ Any new message refreshes the list[^\n]*\n        loadDms\(\);\n      \}/);
  assert.match(page, /useEffect\(\(\) => \(\) => \{\n    dmPeerId\.current = null;\n    window\.clearTimeout\(dmReadTimer\.current\);/, 'leaving My Page cancels it too');
  assert.match(page, /if \(turn === dmInboxTurn\.current\) setDmInbox/, 'an older list load never replaces a newer one');
  assert.match(page, /setDmText\(clearIfUnchanged\(draft\)\)/, 'text typed while sending is kept');
  assert.match(page, /toast\(\{ kind: 'error', title: 'Message not sent', body: e\.message \}\);\n      setDmBusy\(false\);\n      return;/,
    'only a failed send says the message was not sent');
  const server2 = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server2, /markDirectRead\(db, u\.id, Number\(readMark\[1\]\), range\)/);
  const schema = readFileSync(new URL('./db.js', import.meta.url), 'utf8');
  assert.match(schema, /idx_dm_sent ON direct_messages\(from_id, to_id\)/);
  assert.match(schema, /idx_dm_received ON direct_messages\(to_id, from_id, read_at\)/);
  assert.match(page, /Show older conversations/);
  assert.match(page, /withOlderConversations\(inbox, toDmInboxPage\(r\), before\)/);
  // Every page answers for the person it was asked about.
  assert.equal((page.match(/dmPeerId\.current !== peerId\) return;/g) || []).length, 3, 'opening, earlier pages and a failed read mark');
  assert.equal((page.match(/if \(dmPeerId\.current === peerId\) setDmView\(\(view\) => withNewestPage/g) || []).length, 2, 'send and live refresh');
});
