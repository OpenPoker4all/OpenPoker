// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

const BILLING = '/api/marketplace/billing';
const CHIPS = '/api/marketplace/chips';

test('organizer runs Holdem and Omaha cash tables concurrently: setup, hourly credits, independent escrow, stop one while the other keeps dealing, and exact reconciliation', { timeout: 90000 }, async (t) => {
  const srv = await startServer({ env: { GGPOKER_BIND: '127.0.0.1', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const sockets = [];
  let db;
  const post = async (route, token, body) => {
    const response = await srv.post(route, { token, body });
    assert.equal(response.status, 200, `${route}: ${JSON.stringify(response.data)}`);
    return response.data;
  };
  const register = (login) => post('/api/auth/register', null, { login, nick: login, password: 'local-holdem-omaha-test' });
  const open = async (token) => {
    const socket = srv.socket(token); sockets.push(socket); await socket.opened; return socket;
  };
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await register('dual_cash_organizer');
    const [h1, h2, o1, o2] = await Promise.all([
      register('dual_holdem_01'), register('dual_holdem_02'),
      register('dual_omaha_01'), register('dual_omaha_02'),
    ]);

    // Exact service credits: 900 membership + 1000 Hold'em setup + 1000 Omaha setup + 500 Hold'em hr1 + 500 Omaha hr1 = 3900 cents.
    await post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 3900, reference: 'dual-cash-topup' });
    await post(`${BILLING}/subscribe`, owner.token, { role: 'organizer', idempotencyKey: 'dual-membership' });

    db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
    const chipBalance = (account) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, account)?.balance || 0;
    const walletOf = (u) => chipBalance(`wallet:${u.user.id}`);
    assert.equal(walletOf(owner), 100000);

    for (const player of [h1, h2, o1, o2]) {
      await post(`/api/organizers/${owner.user.id}/knock`, player.token, {});
      await post(`/api/organizers/me/requests/${player.user.id}/respond`, owner.token, {decision: 'approved'});
      await post(`${CHIPS}/transfer`, owner.token, { organizerId: owner.user.id, toUserId: player.user.id, amount: 5000, key: `dual-xfer-${player.user.id}` });
      assert.equal(walletOf(player), 5000);
    }
    assert.equal(walletOf(owner), 80000);

    const holdem = await post('/api/tables/host', owner.token, {
      name: 'Organizer Holdem Cash', game: 'holdem', seats: 6,
      sb: 50, bb: 100, min_buyin: 5000, max_buyin: 5000, idempotencyKey: 'dual-holdem-setup',
    });
    const omaha = await post('/api/tables/host', owner.token, {
      name: 'Organizer Omaha Cash', game: 'omaha', seats: 6,
      sb: 50, bb: 100, min_buyin: 5000, max_buyin: 5000, idempotencyKey: 'dual-omaha-setup',
    });
    assert.notEqual(holdem.id, omaha.id);

    await post(`${BILLING}/cash/${holdem.id}/start`, owner.token, { idempotencyKey: 'dual-holdem-hr1' });
    await post(`${BILLING}/cash/${omaha.id}/start`, owner.token, { idempotencyKey: 'dual-omaha-hr1' });

    const billAfterStart = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(billAfterStart.balance_cents, 0, 'membership (900) + 2 setups (2000) + 2 first hours (1000) consume all 3900 cents');
    assert.equal(billAfterStart.cash_usage.paid_hours, 2, 'running both tables consumes 2 cumulative paid hours');
    assert.equal(billAfterStart.cash_usage.next_hour, 3);
    assert.equal(billAfterStart.cash_usage.next_hour_cents, 500);
    assert.equal(Number(billAfterStart.tables.find((x) => x.id === holdem.id).session.active), 1);
    assert.equal(Number(billAfterStart.tables.find((x) => x.id === omaha.id).session.active), 1);

    // Seat two players on Hold'em and two on Omaha concurrently and play live hands on both.
    const errors = [];
    const wireTable = async (tableId, pair, targetHands) => {
      const seated = [];
      const latest = new Map(), acted = new Set(), hands = new Map();
      let holeCardCount = 0, enabled = false, sittingOut = false, lastState = null;
      const handle = (socket, msg) => {
        if (msg.type === 'error') errors.push(`${tableId}: ${msg.error}`);
        if (msg.type !== 'state' || msg.state.id !== tableId) return;
        const state = msg.state;
        latest.set(socket, msg);
        lastState = state;
        const me = state.players.find((p) => p.isMe);
        if (me?.cards?.length) holeCardCount = Math.max(holeCardCount, me.cards.length);
        if (!enabled || sittingOut) return;
        if (state.street === 'ended') {
          hands.set(state.handId, { hand: state.handNo, rake: state.rake });
          if (hands.size >= targetHands) {
            sittingOut = true;
            for (const s of seated) s.send({ type: 'sit_out', tableId, value: true });
          }
          return;
        }
        const actor = state.players.find((p) => p.id === state.actor && p.isMe);
        const turn = `${state.handId}:${state.turnNo}`;
        if (!actor || acted.has(turn)) return;
        acted.add(turn);
        socket.send({ type: 'action', tableId, action: state.currentBet > actor.bet ? 'call' : 'check', amount: 0, handNo: state.handNo, turnNo: state.turnNo });
      };
      for (const [seat, player] of pair.entries()) {
        const socket = await open(player.token);
        seated.push(socket);
        socket.ws.on('message', (raw) => handle(socket, JSON.parse(String(raw))));
        socket.send({ type: 'join_table', tableId, buyin: 5000, seat });
        await socket.next((m) => m.type === 'joined' && m.tableId === tableId && m.seat === seat);
      }
      const isDone = (state) => {
        if (!state || hands.size < targetHands) return false;
        const occupied = state.players.filter((p) => !p.empty);
        return occupied.length === 2 && occupied.every((p) => p.sittingOut);
      };
      return {
        seated, hands,
        holeCards: () => holeCardCount,
        start: () => {
          enabled = true;
          for (const [s, msg] of latest) handle(s, msg);
        },
        waitDone: async () => {
          if (isDone(lastState)) return lastState;
          const m = await seated[0].next((msg) => msg.type === 'state' && msg.state.id === tableId && isDone(msg.state), 30000);
          return m.state;
        },
        resumeFor: (moreHands) => {
          targetHands += moreHands;
          sittingOut = false;
          for (const s of seated) s.send({ type: 'sit_out', tableId, value: false });
          for (const s of seated) s.send({ type: 'post_now', tableId });
        },
      };
    };

    const [holdemRun, omahaRun] = await Promise.all([
      wireTable(holdem.id, [h1, h2], 1),
      wireTable(omaha.id, [o1, o2], 1),
    ]);
    assert.equal(chipBalance(`table:${holdem.id}`), 10000);
    assert.equal(chipBalance(`table:${omaha.id}`), 10000);
    holdemRun.start();
    omahaRun.start();

    await Promise.all([holdemRun.waitDone(), omahaRun.waitDone()]);
    assert.equal(holdemRun.holeCards(), 2, 'Holdem deals 2 hole cards');
    assert.equal(omahaRun.holeCards(), 4, 'Omaha deals 4 hole cards');

    // Stop ONLY Hold'em; Omaha must keep dealing cleanly.
    await post(`${BILLING}/cash/${holdem.id}/stop`, owner.token, {});
    const billMid = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(Number(billMid.tables.find((x) => x.id === holdem.id).session.active), 0);
    assert.equal(Number(billMid.tables.find((x) => x.id === omaha.id).session.active), 1);

    omahaRun.resumeFor(1);
    await omahaRun.waitDone();
    assert.equal(omahaRun.hands.size, 2, 'Omaha deals a second hand while Holdem is stopped');

    // Leave both tables and verify exact per-table escrow release and chip conservation.
    const watcher = await open(owner.token);
    for (const [tableId, run] of [[holdem.id, holdemRun], [omaha.id, omahaRun]]) {
      watcher.send({ type: 'join_table', tableId, observe: true });
      await watcher.next((m) => m.type === 'joined' && m.tableId === tableId);
      for (const s of run.seated) s.send({ type: 'leave_table', tableId });
      await watcher.next((m) => m.type === 'state' && m.state.id === tableId && m.state.players.every((p) => p.empty));
    }
    await srv.get(`${CHIPS}/me`, { token: owner.token });

    const totalRake = [...holdemRun.hands.values(), ...omahaRun.hands.values()].reduce((sum, h) => sum + h.rake, 0);
    assert.ok(totalRake > 0, 'rake was burned across both tables');
    assert.equal(chipBalance('burn'), totalRake);
    assert.equal(chipBalance(`table:${holdem.id}`), 0);
    assert.equal(chipBalance(`table:${omaha.id}`), 0);
    const openSessions = db.prepare("SELECT COUNT(*) n FROM organizer_chip_sessions WHERE organizer_id=? AND status='open'").get(owner.user.id).n;
    assert.equal(openSessions, 0);
    const playerTotal = [h1, h2, o1, o2].reduce((sum, p) => sum + walletOf(p), 0);
    assert.equal(walletOf(owner) + playerTotal + totalRake, 100000, 'all 100,000 organizer chips reconcile across both cash tables');
    assert.deepEqual(errors, []);
    t.diagnostic(JSON.stringify({
      holdemHands: holdemRun.hands.size, omahaHands: omahaRun.hands.size,
      holdemHoleCards: holdemRun.holeCards(), omahaHoleCards: omahaRun.holeCards(),
      totalRakeBurned: totalRake, playerTotal, organizerRemaining: walletOf(owner),
      serviceCreditsRemainingCents: billMid.balance_cents, paidHours: billMid.cash_usage.paid_hours,
    }));
  } finally {
    await Promise.all(sockets.filter((s) => s.ws.readyState !== 3).map((s) => s.close()));
    db?.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});
