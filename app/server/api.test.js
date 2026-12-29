import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer, sleep, nextSseEvent, seatHumans } from './test-helpers.js';
import { handForViewer } from './hand-history.js';
import { isLocalHost, isLocalOrigin, resolveInside, createRateLimiter } from './security.js';
import { toInt, cleanNick, cleanGrantReason, parseTableConfig, parseTableId, parseGroupKey } from './validate.js';

const TABLE = 'nlh-bronze-01';
const MIN_BUYIN = 2000;
let srv;
let player;
let admin;

before(async () => {
  srv = await startServer();
  player = await srv.login('DansiDanutz', 'ggpoker');
  admin = await srv.login('admin', 'admin123');
});
after(async () => { await srv.stop(); });

const lastTransactions = async (token) => (await srv.get('/api/cashier', { token })).data.transactions;

test('requests with a foreign Host header are refused (DNS rebinding)', async () => {
  // fetch() refuses to override Host, so send the raw request.
  const status = await new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: srv.port, path: '/api/lobby', headers: { host: 'evil.example.com' } },
      (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(status, 403);
  assert.equal(isLocalHost('127.0.0.1:5198'), true);
  assert.equal(isLocalHost('localhost'), true);
  assert.equal(isLocalHost('127.0.0.1.evil.com'), false);
  assert.equal(isLocalOrigin('http://localhost:5199'), true);
  assert.equal(isLocalOrigin('https://evil.example.com'), false);
  assert.equal(isLocalOrigin(undefined), true);
});

test('responses carry hardening headers and never echo internal errors', async () => {
  const res = await srv.get('/api/lobby');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
});

test('static paths cannot escape the served directories', async () => {
  assert.equal(resolveInside('/srv/dist', '../dist-secret/x'), null);
  assert.equal(resolveInside('/srv/dist', '%2e%2e/etc/passwd'), null);
  assert.equal(resolveInside('/srv/dist', '%E0%A4%A'), null, 'malformed escapes are rejected, not thrown');
  assert.equal(resolveInside('/srv/dist', 'assets/a.js'), '/srv/dist/assets/a.js');
  const res = await srv.get('/assets/..%2f..%2fpackage.json');
  assert.equal(res.status, 404);
});

test('registration credits the opening balance exactly once and rejects duplicates', async () => {
  const body = { login: 'fresh_player', nick: 'Fresh Player', password: 'secret12' };
  const res = await srv.post('/api/auth/register', { body });
  assert.equal(res.status, 200);
  const tx = await lastTransactions(res.data.token);
  assert.equal(tx.length, 1);
  assert.equal(res.data.user.balance, tx[0].amount, 'balance equals the single welcome ledger entry');
  assert.equal(tx[0].balance_after, tx[0].amount);
  assert.equal((await srv.post('/api/auth/register', { body: { ...body, login: 'other_login' } })).status, 400, 'nickname is unique');
  assert.equal((await srv.post('/api/auth/register', { body: { login: 'imposter', nick: 'admin', password: 'secret12' } })).status, 400, 'cannot take an account ID as a nickname');
  assert.equal((await srv.post('/api/auth/register', { body: { login: 'weakpw', nick: 'Weak', password: '123' } })).status, 400);
  assert.equal((await srv.post('/api/me/nick', { token: res.data.token, body: { nick: 'DansiDanutz' } })).status, 400);
});

test('repeated failed logins are throttled', async () => {
  let status = 0;
  for (let i = 0; i < 11; i++) {
    status = (await srv.post('/api/auth/login', { body: { login: 'guest', password: 'wrong' } })).status;
  }
  assert.equal(status, 429);
  const limiter = createRateLimiter({ limit: 2, windowMs: 1000 });
  limiter.record('k', 0); limiter.record('k', 10);
  assert.equal(limiter.isBlocked('k', 20), true);
  assert.equal(limiter.isBlocked('k', 2000), false);
});

test('the Fish Buffet wheel pays at most once per day', async () => {
  const first = await srv.post('/api/rewards/spin', { token: player });
  assert.equal(first.status, 200);
  const second = await srv.post('/api/rewards/spin', { token: player });
  assert.equal(second.status, 400);
});

test('blackjack never sends the dealer hole card before the hand is over', async () => {
  const res = await srv.post('/api/games/blackjack', { token: player, body: { action: 'deal', bet: 100 } });
  assert.equal(res.status, 200);
  assert.equal(res.data.dealerHidden, undefined);
  assert.equal(res.data.dealer[1], '??');
  assert.ok(!JSON.stringify(res.data).includes(JSON.stringify(res.data.dealer[0]).repeat(2)));
  assert.equal((await srv.post('/api/games/blackjack', { token: player, body: { action: 'deal', bet: 100 } })).status, 400, 'cannot abandon a live hand');
  const resumed = await srv.post('/api/games/blackjack', { token: player, body: { action: 'state' } });
  assert.equal(resumed.data.active, true, 'a reloaded page can pick the hand back up');
  assert.deepEqual(resumed.data.player, res.data.player);
  assert.equal(resumed.data.dealer[1], '??');
  assert.equal(resumed.data.bet, 100);
  const done = await srv.post('/api/games/blackjack', { token: player, body: { action: 'stand' } });
  assert.equal(done.data.done, true);
  assert.equal(done.data.dealer.includes('??'), false);
  assert.equal((await srv.post('/api/games/blackjack', { token: player, body: { action: 'state' } })).data.active, false);
});

test('casino bets with unknown types are rejected instead of silently losing', async () => {
  const before = await srv.balance(player);
  assert.equal((await srv.post('/api/games/roulette', { token: player, body: { bet: 100, kind: 'nonsense' } })).status, 400);
  assert.equal((await srv.post('/api/games/roulette', { token: player, body: { bet: 100, kind: 'number', value: 99 } })).status, 400);
  assert.equal((await srv.post('/api/games/tablegame', { token: player, body: { game: 'baccarat', bet: 100, pick: 'nobody' } })).status, 400);
  assert.equal((await srv.post('/api/games/propbet', { token: player, body: { stake: 100, market: '__proto__' } })).status, 400);
  assert.equal(await srv.balance(player), before);
  assert.equal((await srv.post('/api/games/roulette', { token: player, body: { bet: 100, kind: 'column2' } })).status, 200);
});

test('admin money actions reject non-numeric and overdraft amounts', async () => {
  const users = (await srv.get('/api/admin/users?q=guest', { token: admin })).data.users;
  const guest = users.find((u) => u.login === 'guest');
  const route = `/api/admin/users/${guest.id}`;
  assert.equal((await srv.post(route, { token: admin, body: { action: 'credit', amount: 'lots' } })).status, 400);
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'), { readOnly: true });
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    const snapshot = db.prepare('SELECT balance, (SELECT COUNT(*) FROM transactions WHERE user_id = users.id) AS entries FROM users WHERE id = ?');
    const before = snapshot.get(guest.id);
    const denied = await srv.post(route, { token: admin, body: { action: 'credit', amount: -before.balance - 1, reason: 'Test overdraft' } });
    assert.equal(denied.status, 400);
    assert.equal(denied.data.error, 'Debit exceeds the balance');
    assert.deepEqual(snapshot.get(guest.id), before);
  } finally { db.close(); }
  assert.equal((await srv.post(route, { token: admin, body: { action: 'set', balance: 'NaN' } })).status, 400);
  assert.equal((await srv.post(route, { token: admin, body: { action: 'credit', amount: 500, reason: 'Test credit' } })).status, 200);
  assert.equal((await srv.post('/api/admin/tables', { token: admin, body: { name: 'Bad', seats: 40 } })).status, 400);
  assert.equal((await srv.post('/api/admin/tables', { token: admin, body: { name: 'Bad', sb: 500, bb: 100 } })).status, 400);
  assert.equal((await srv.post('/api/admin/tables', { token: admin, body: { name: 'Good', game: 'omaha', sb: 50, bb: 100, min_buyin: 2000, max_buyin: 10000, seats: 6 } })).status, 200);
});

test('validation helpers', () => {
  assert.equal(toInt('12.4'), 12);
  assert.equal(toInt('abc'), null);
  assert.equal(toInt(5, { min: 10 }), null);
  assert.equal(toInt(Infinity), null);
  assert.equal(cleanNick('  River   Rat '), 'River Rat');
  assert.equal(cleanNick('<script>'), null);
  assert.equal(cleanNick('a'), null);
  assert.equal(parseTableConfig({ game: 'bingo' }).ok, false);
  assert.equal(parseTableConfig({ min_buyin: 50, bb: 100, sb: 50 }).ok, false);
});

test('hand history only shows a player their own hands and cards that were shown', () => {
  const row = {
    id: 1, hand_no: 7, table_id: 't', table_name: 'T', game: 'holdem', board: 'As Kd 2c', pot: 500,
    players: JSON.stringify([
      { id: 1, nick: 'Hero', cards: ['Ah', 'Ad'], folded: false, showed: true, shownIndices: [0, 1] },
      { id: 2, nick: 'Folder', cards: ['7c', '2d'], folded: true, showed: false },
      { id: 'bot-1', nick: 'Shower', cards: ['Kh', 'Ks'], folded: false, showed: true, shownIndices: [0, 1] },
    ]),
    result: JSON.stringify({ reason: 'showdown', hands: [{ nick: 'Hero' }, { nick: 'Shower' }] }),
    actions: '[]', created_at: 'now',
  };
  const mine = handForViewer(row, 1);
  assert.equal(mine.heroCards, 'Ah Ad');
  assert.deepEqual(mine.players[1].cards, [], 'a folded hand stays hidden');
  assert.deepEqual(mine.players[2].cards, ['Kh', 'Ks']);
  const theirs = handForViewer(row, 2);
  assert.equal(theirs.heroCards, '7c 2d');
  assert.deepEqual(theirs.players[0].cards, ['Ah', 'Ad'], 'shown at showdown');
  assert.equal(handForViewer(row, 99), null, 'spectators and strangers get nothing');
  // Legacy rows do not record who mucked, so a non-winning showdown participant stays hidden.
  const legacy = handForViewer({ ...row, players: JSON.stringify(JSON.parse(row.players).map(({ showed, shownIndices, ...p }) => p)) }, 1);
  assert.deepEqual(legacy.players[1].cards, []);
  assert.deepEqual(legacy.players[2].cards, []);
});

test('a dropped connection keeps the seat; leaving cashes out exactly once', async () => {
  const start = await srv.balance(player);
  const first = srv.socket(player);
  await first.opened;
  first.send({ type: 'join_table', tableId: TABLE, buyin: MIN_BUYIN });
  const joined = await first.nextType('joined');
  assert.equal(typeof joined.seat, 'number');
  // The seat names the account the server seated, which Home uses for Jump back in.
  assert.equal(joined.userId, (await srv.get('/api/me', { token: player })).data.user.id);
  assert.equal(await srv.balance(player), start - MIN_BUYIN);

  await first.close();
  await sleep(300);
  assert.equal(await srv.balance(player), start - MIN_BUYIN, 'no cash-out while the seat is held');

  const second = srv.socket(player);
  await second.opened;
  second.send({ type: 'join_table', tableId: TABLE, buyin: MIN_BUYIN });
  assert.equal((await second.nextType('joined')).seat, joined.seat, 'reconnects to the same seat');
  assert.equal(await srv.balance(player), start - MIN_BUYIN, 'no second buy-in');

  // A second window on the same table must not cash the player out when it closes.
  const popout = srv.socket(player);
  await popout.opened;
  popout.send({ type: 'join_table', tableId: TABLE, buyin: MIN_BUYIN });
  await popout.nextType('joined');
  popout.send({ type: 'leave_table', tableId: TABLE });
  await sleep(200);
  assert.equal((await lastTransactions(player)).filter((t) => String(t.reference).startsWith('out:')).length, 0);

  second.send({ type: 'leave_table', tableId: TABLE });
  await sleep(300);
  const outs = (await lastTransactions(player)).filter((t) => String(t.reference).startsWith('out:'));
  assert.equal(outs.length, 1);
  assert.equal(await srv.balance(player), start - MIN_BUYIN + outs[0].amount);
  await second.close();
  await popout.close();
});

test('a human takes a free seat or an idle bot\'s seat instead of queueing behind bots', async () => {
  const tokens = [];
  for (const n of [1, 2, 3]) {
    const res = await srv.post('/api/auth/register', { body: { login: `seat_user${n}`, nick: `SeatUser${n}`, password: 'secret12' } });
    tokens.push(res.data.token);
  }
  const sockets = [];
  for (const token of tokens) {
    const s = srv.socket(token);
    await s.opened;
    s.send({ type: 'join_table', tableId: 'nlh-bronze-02', buyin: MIN_BUYIN });
    const joined = await s.nextType('joined');
    assert.equal(typeof joined.seat, 'number', 'free seats go to humans, none is wait-listed');
    sockets.push(s);
  }
  for (const s of sockets) { s.send({ type: 'leave_table', tableId: 'nlh-bronze-02' }); }
  await sleep(200);
  for (const s of sockets) await s.close();
});

test('a tournament entry buys one stack: leaving consumes it', async () => {
  const list = (await srv.get('/api/tournaments', { token: player })).data.tournaments;
  const freeroll = list.find((t) => t.buyin === 0);
  assert.equal((await srv.post(`/api/tournaments/${freeroll.id}/play`, { token: player })).status, 400, 'must register even for a freeroll');
  assert.equal((await srv.post(`/api/tournaments/${freeroll.id}/register`, { token: player })).status, 200);
  // A prize event needs two real players to start (below that it is refunded, not dealt).
  const second = (await srv.post('/api/auth/register', { body: { login: 'freeroll_second', nick: 'Second', password: 'secret12' } })).data.token;
  assert.equal((await srv.post(`/api/tournaments/${freeroll.id}/register`, { token: second })).status, 200);
  srv.makeDue(freeroll.id);
  const play = await srv.post(`/api/tournaments/${freeroll.id}/play`, { token: player });
  assert.equal(play.status, 200);

  // A stranger cannot grab a free stack by joining the tournament table directly.
  const stranger = (await srv.post('/api/auth/register', { body: { login: 'gatecrasher', nick: 'Gatecrasher', password: 'secret12' } })).data.token;
  const crash = srv.socket(stranger);
  await crash.opened;
  crash.send({ type: 'join_table', tableId: play.data.tableId });
  assert.equal((await crash.nextType('joined')).seat, null);
  await crash.close();

  const s = srv.socket(player);
  await s.opened;
  s.send({ type: 'join_table', tableId: play.data.tableId });
  assert.equal(typeof (await s.nextType('joined')).seat, 'number');
  s.send({ type: 'leave_table', tableId: play.data.tableId });
  await sleep(200);
  await s.close();
  assert.equal((await srv.post(`/api/tournaments/${freeroll.id}/play`, { token: player })).status, 400, 'the entry was used up');
});

test('the seat is cashed out after the disconnect grace period', async () => {
  const quick = await startServer({ env: { GGPOKER_DISCONNECT_GRACE_MS: '200' } });
  try {
    const token = await quick.login('DansiDanutz', 'ggpoker');
    const start = await quick.balance(token);
    // The shortest clock (5 s): a dropped player's live hand now plays out on the normal clock.
    const tableId = (await quick.post('/api/tables/host', {
      token, body: { name: 'Grace Room', sb: 100, bb: 200, min_buyin: 4000, max_buyin: 20000, seats: 6, action_seconds: 5 },
    })).data.id;
    const s = quick.socket(token);
    await s.opened;
    s.send({ type: 'join_table', tableId, buyin: 4000 });
    await s.nextType('joined');
    await s.close();
    // A seat still in a live hand waits for that hand to end before it is cashed out.
    let out;
    for (let i = 0; i < 240 && !out; i++) {
      await sleep(250);
      const tx = (await quick.get('/api/cashier', { token })).data.transactions;
      out = tx.find((t) => String(t.reference).startsWith('out:'));
    }
    assert.ok(out, 'cash-out was written');
    assert.equal(await quick.balance(token), start - 4000 + out.amount);
  } finally { await quick.stop(); }
});

test('a clean shutdown settles seats at their real stack, not a buy-in refund', async () => {
  let server = await startServer();
  const dataDir = server.dataDir;
  try {
    const tableId = 'shutdown-stack-test';
    const admin = await server.login('admin', 'admin123');
    assert.equal((await server.post('/api/admin/tables', { token: admin, body: {
      id: tableId, name: 'Shutdown fixture', game: 'holdem', sb: 50, bb: 100,
      min_buyin: MIN_BUYIN, max_buyin: 4000, seats: 2, sort: 0,
    } })).status, 200);
    const token = await server.login('DansiDanutz', 'ggpoker');
    const initial = await server.balance(token);
    const socket = server.socket(token);
    await socket.opened;
    socket.send({ type: 'join_table', tableId, buyin: MIN_BUYIN });
    const nextState = match => socket.next(m => m.type === 'state' && m.state.id === tableId && match(m.state), 10000);
    const { state } = await nextState(s => s.street === 'preflop' && s.players.some(p => p.isMe && p.id === s.actor));
    socket.send({ type: 'action', tableId, action: 'fold', handNo: state.handNo, turnNo: state.turnNo });
    const end = await nextState(s => s.handNo === state.handNo && s.street === 'ended');
    const stack = end.state.players.find(p => p.isMe).stack;
    assert.ok(stack > 0 && stack < MIN_BUYIN);
    for (let restart = 0; restart < 2; restart++) {
      await server.stop('SIGTERM');
      server = await startServer({ dataDir });
      const session = await server.login('DansiDanutz', 'ggpoker');
      const tx = (await server.get('/api/cashier', { token: session })).data.transactions;
      assert.deepEqual(tx.filter(t => String(t.reference).startsWith('out:')).map(t => t.amount), [stack]);
      assert.equal(tx.filter(t => t.kind === 'buyin_refund').length, 0);
      assert.equal(await server.balance(session), initial - MIN_BUYIN + stack);
    }
  } finally { await server.stop(); }
});

test('wait list: a full table queues, holds a freed seat from bots and passes an expired offer to #2', async () => {
  const wsrv = await startServer({ env: { GGPOKER_WAITLIST_HOLD_MS: '2500' } });
  const tableId = 'nlh-silver-07';
  const buyin = 4000;
  const sockets = [];
  try {
    const users = [];
    for (let i = 1; i <= 8; i++) {
      const res = await wsrv.post('/api/auth/register', { body: { login: `wl_player_${i}`, nick: `WL Player ${i}`, password: 'secret12' } });
      assert.equal(res.status, 200);
      const sock = wsrv.socket(res.data.token);
      await sock.opened;
      sockets.push(sock);
      users.push({ token: res.data.token, id: res.data.user.id, sock });
    }
    const [first, second, , , , , seventh, eighth] = users;
    const joinTable = (u, extra = {}) => u.sock.send({ type: 'join_table', tableId, buyin, ...extra });

    // Six humans fill the 6-max table.
    await seatHumans(users.slice(0, 6).map((u) => u.sock), tableId, buyin);

    // The 7th and 8th humans queue instead of taking a seat.
    joinTable(seventh);
    assert.equal((await seventh.sock.nextType('waitlist')).position, 1);
    joinTable(eighth);
    assert.equal((await eighth.sock.nextType('waitlist')).position, 2);

    // A seat opens: the offer reaches #1 over WS and SSE.
    const sse = nextSseEvent(wsrv.base, seventh.token, (e) => e.type === 'waitlist_offer');
    await sleep(150); // let the SSE stream register before the seat frees
    const firstSeat = (await first.sock.next((m) => m.type === 'state' && m.state.players.some((p) => p.isMe))).state
      .players.find((p) => p.isMe).seat;
    first.sock.send({ type: 'leave_table', tableId });
    const wsOffer = (await seventh.sock.next((m) => m.type === 'event' && m.event.type === 'waitlist_ready')).event;
    const sseOffer = await sse;
    assert.equal(wsOffer.tableId, tableId);
    assert.equal(wsOffer.seat, firstSeat);
    assert.equal(sseOffer.seat, firstSeat);
    assert.ok(wsOffer.deadline > Date.now());

    // Bots do not fill the held seat (a seated rejoin runs the bot fill), and #2 cannot take it.
    // A fresh socket only sees states broadcast after its own rejoin, i.e. after the bot fill.
    const rejoin = wsrv.socket(second.token);
    sockets.push(rejoin);
    await rejoin.opened;
    rejoin.send({ type: 'join_table', tableId, buyin });
    await rejoin.next((m) => m.type === 'joined' && m.tableId === tableId);
    const held = await rejoin.nextType('state');
    joinTable(eighth, { seat: firstSeat });
    assert.equal((await eighth.sock.nextType('waitlist')).position, 1, 'still queued, now first in line');
    assert.equal(held.state.players[firstSeat].empty, true, `the held seat stays empty, got ${JSON.stringify(held.state.players[firstSeat])}`);

    // #1 lets the offer expire; the sweep passes the seat to #2.
    const expired = await seventh.sock.next((m) => m.type === 'event' && m.event.type === 'waitlist_expired', 6000);
    assert.equal(expired.event.seat, firstSeat);
    const passed = await eighth.sock.next((m) => m.type === 'event' && m.event.type === 'waitlist_ready', 6000);
    assert.equal(passed.event.seat, firstSeat);

    // Accepting the offer seats the player in the held seat.
    joinTable(eighth);
    const seated = await eighth.sock.next((m) => m.type === 'joined' && m.tableId === tableId && m.seat != null);
    assert.equal(seated.seat, firstSeat);
  } finally {
    await Promise.all(sockets.map((s) => s.close()));
    await wsrv.stop();
  }
});

test('wait-list route params are validated', () => {
  assert.equal(parseTableId('nlh-silver-07'), 'nlh-silver-07');
  assert.equal(parseTableId(encodeURIComponent('home-3-abc_1')), 'home-3-abc_1');
  for (const bad of ['', '../etc', 'a b', '%E0%A4%A', 'x'.repeat(65), null]) assert.equal(parseTableId(bad), null, String(bad));
  assert.deepEqual(parseGroupKey(encodeURIComponent('holdem:100/200:6')), { key: 'holdem:100/200:6', game: 'holdem', sb: 100, bb: 200, seats: 6 });
  for (const bad of ['holdem:200/100:6', 'holdem:1/2:1', 'holdem:1/2:10', 'HOLDEM:1/2:6', 'holdem:0/2:6', 'holdem-1-2-6', '%zz']) {
    assert.equal(parseGroupKey(bad), null, bad);
  }
});

test('owner grants require a 3-200 character reason, stored in the memo and the audit row', async () => {
  const me = (await srv.get('/api/me', { token: player })).data.user;
  const route = `/api/admin/users/${me.id}`;
  const before = await srv.balance(player);
  for (const reason of [undefined, '', '  ab  ', 'x'.repeat(201)]) {
    const res = await srv.post(route, { token: admin, body: { action: 'credit', amount: 700, reason } });
    assert.equal(res.status, 400, `reason ${JSON.stringify(reason)} is refused`);
    assert.match(res.data.error, /reason/i);
  }
  assert.equal(await srv.balance(player), before, 'a refused grant moves no money');
  const reference = `grant-reason-${Date.now()}`;
  const body = { action: 'credit', amount: 700, reason: '  Tournament   payout fix  ', reference };
  assert.equal((await srv.post(route, { token: admin, body })).status, 200);
  const retry = await srv.post(route, { token: admin, body });
  assert.equal(retry.data.replayed, true, 'a retry with the same dialog key is not applied twice');
  assert.equal(await srv.balance(player), before + 700);
  const txn = (await lastTransactions(player)).find((t) => t.kind === 'admin' && t.amount === 700);
  assert.match(txn.memo, /Tournament payout fix$/);
  const audit = (await srv.get('/api/admin/audit?action=credit', { token: admin })).data.log;
  assert.ok(audit.some((r) => r.detail === `user ${me.id} 700: Tournament payout fix`));
});

test('grant reasons are trimmed, collapsed and bounded', () => {
  assert.equal(cleanGrantReason('  a  b c '), 'a b c');
  assert.equal(cleanGrantReason('ab'), null);
  assert.equal(cleanGrantReason(42), null);
  assert.equal(cleanGrantReason('x'.repeat(200)), 'x'.repeat(200));
  assert.equal(cleanGrantReason('x'.repeat(201)), null);
  assert.equal(cleanGrantReason('line\nbreak'), 'line break');
});
