// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

const BILLING = '/api/marketplace/billing';
const CHIPS = '/api/marketplace/chips';

test('organizer tournament economics: 11-chip ticket (10 pool + 1 burned rake), auto Cash Chip rebuy ticket, winners paid from pool, rake burned, OpenPlayers meters every bullet', { timeout: 90000 }, async (t) => {
  const srv = await startServer({ env: { GGPOKER_BIND: '127.0.0.1', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce', GGPOKER_TOURNEY_SCHEDULER_MS: '50' } });
  const sockets = [];
  let db;
  const post = async (route, token, body) => {
    const r = await srv.post(route, { token, body });
    assert.equal(r.status, 200, `${route}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const reg = (login) => post('/api/auth/register', null, { login, nick: login, password: 'econ-e2e-password' });
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await reg('econ_organizer');
    const [p1, p2, p3] = await Promise.all([reg('econ_p1'), reg('econ_p2'), reg('econ_p3')]);

    // Fund exact service credits: 900 membership + 500 tournament setup + 3*35 (105) initial entries + 35 rebuy entry = 1540 cents.
    await post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 1540, reference: 'econ-topup' });
    await post(`${BILLING}/subscribe`, owner.token, { role: 'organizer', idempotencyKey: 'econ-sub' });

    db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
    const chipBal = (acct) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, acct)?.balance || 0;
    const wallet = (u) => chipBal(`wallet:${u.user.id}`);
    assert.equal(wallet(owner), 100000);

    // Fund each player with 100 Cash Chips (enough for 11-chip entry + 11-chip auto-rebuy).
    for (const p of [p1, p2, p3]) {
      await post(`${CHIPS}/transfer`, owner.token, { organizerId: owner.user.id, toUserId: p.user.id, amount: 100, key: `fund-${p.user.id}` });
      assert.equal(wallet(p), 100);
    }
    assert.equal(wallet(owner), 99700);

    // Organizer creates a Cash Chip Rebuy tournament: ticket = 11 Cash Chips (10 prize pool + 1 organizer rake).
    const startAt = new Date(Date.now() + 3600000).toISOString();
    const created = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: '11-Chip Rebuy Cup', format: 'NLH',
      buyin: 10, fee: 1, starting_stack: 1000, blind_speed: 5, late_reg: 30, max_players: 9,
      rebuy_max: 2, rebuy_until_level: 6, rebuy_cost: 10, rebuy_chips: 1000,
      start_at: startAt, idempotencyKey: 'econ-tourney-setup',
    });
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 140, '900 membership + 500 setup = 1400 debited, 140 left for 4 bullets');

    // All 3 players buy 11-chip tickets from their Cash Chip cashier and redeem them.
    for (const p of [p1, p2, p3]) {
      const issued = await post(`${CHIPS}/tickets`, p.token, { tournamentId: created.id, key: `tkt-${p.user.id}` });
      await post(`${CHIPS}/tickets/${issued.id}/redeem`, p.token, {});
      assert.equal(wallet(p), 89, '100 - 11 ticket = 89 Cash Chips');
    }
    assert.equal(chipBal(`event:${created.id}`), 33);

    // An organizer event breaks for five minutes at :55 of every hour and deals no hand meanwhile.
    // This one has no break, so a run in those minutes still plays past its first hand.
    db.prepare('UPDATE tournaments SET break_len_min=0 WHERE id=?').run(created.id);

    // Trigger tournament start.
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), created.id);
    await srv.get(`/api/tournaments/${created.id}`, { token: owner.token });
    let status;
    for (let i = 0; i < 60; i++) {
      status = db.prepare('SELECT status FROM tournaments WHERE id=?').get(created.id).status;
      if (status === 'running') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(status, 'running');

    // At start: 30 stays in prize pool, 3 fee is burned (leaving circulation), 3*35=105 cents metered by OpenPlayers!
    assert.equal(chipBal(`event:${created.id}`), 30, '3 x 10 buy-in in prize pool');
    assert.equal(wallet(owner), 99700, 'organizer wallet stays at 99,700; rake is burned');
    assert.equal(chipBal('burn'), 3, '3 x 1 entry fee burned');
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 35, '3 initial entrants metered at 35c each (105c), 35c left');

    // Seat all 3 players on the tournament table.
    const tableIds = new Set();
    for (const p of [p1, p2, p3]) {
      const play = await post(`/api/tournaments/${created.id}/play`, p.token, {});
      tableIds.add(play.tableId);
      const sock = srv.socket(p.token); sockets.push(sock); await sock.opened;
      sock.send({ type: 'join_table', tableId: play.tableId, rejoin: true });
      await sock.next((m) => m.type === 'joined' && m.tableId === play.tableId);
    }
    assert.equal(tableIds.size, 1);

    // Player 1 automatically rebuys from Cash Chip cashier (10 pool + 1 burned fee = 11 Cash Chips).
    const rebuy = await post(`/api/tournaments/${created.id}/rebuy`, p1.token, { idempotencyKey: 'p1-auto-rebuy-1' });
    assert.equal(rebuy.ok, true);
    assert.equal(wallet(p1), 78, '89 - 11 auto-rebuy ticket = 78 Cash Chips');
    assert.equal(chipBal(`event:${created.id}`), 40, 'prize pool grew from 30 to 40');
    assert.equal(chipBal('burn'), 4, '+1 fee burned from rebuy (total 4 burned)');
    assert.equal(wallet(owner), 99700, 'organizer wallet remains 99,700; rake is burned so organizer replenishes Cash Chips');
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 0, '4th bullet metered at 35c -> 0 cents remaining');

    // Play out all-in to completion and verify winners receive all 40 Cash Chips while organizer keeps the 4 rake.
    // All-in every hand ends the event once a short stack loses, but a run of short-stack wins and split pots
    // can last many hands of about 6 s each and outrun the wait below. After MAX_ALLIN_HANDS hands, everyone
    // but the chip leader leaves the event: a forfeit that ends it like a bust, with the pool still paid by place.
    const MAX_ALLIN_HANDS = 3;
    const [tableId] = [...tableIds];
    const acted = new Set(), left = new Set(), endedHands = new Set(), serverErrors = [];
    let lastTable = '';
    for (const sock of sockets) {
      sock.ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'error') serverErrors.push(msg.error);
        if (msg.type !== 'state' || msg.state.id !== tableId) return;
        const s = msg.state;
        const me = s.players.find((pl) => pl.isMe);
        if (!me) return;
        const withChips = s.players.filter((pl) => pl.id != null && pl.stack > 0);
        lastTable = `hand ${s.handNo} ${s.street}, stacks ${withChips.map((pl) => pl.stack).join('/')}`;
        if (s.street === 'ended') {
          endedHands.add(s.handId);
          const [leader] = [...withChips].sort((a, b) => b.stack - a.stack || a.id - b.id);
          const busted = me.stack === 0 && !me.pendingChips;
          const forfeits = endedHands.size >= MAX_ALLIN_HANDS && leader && leader.id !== me.id;
          if ((busted || forfeits) && !left.has(me.id)) {
            left.add(me.id);
            sock.send({ type: 'leave_table', tableId });
          }
          return;
        }
        const key = `${s.handId}:${s.turnNo}`;
        if (me.id !== s.actor || acted.has(key)) return;
        acted.add(key);
        sock.send({ type: 'action', tableId, action: 'allin', amount: 0, handNo: s.handNo, turnNo: s.turnNo });
      });
      sock.send({ type: 'join_table', tableId, rejoin: true });
    }
    let finished;
    for (let i = 0; i < 600; i++) {
      finished = db.prepare('SELECT status FROM tournaments WHERE id=?').get(created.id).status;
      if (finished === 'completed') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.equal(finished, 'completed', `after ${endedHands.size} hands (${lastTable}); server errors: ${serverErrors.join('; ') || 'none'}`);

    // Total Cash Chips: 3 players started with 300, spent 44 (4 tickets), won 40 prize pool -> 296 total (organizer owes 296 instead of 300 -> +4 real-money profit).
    // 4 Cash Chips were burned (4 x 1 fee), organizer wallet = 99,700. 99,700 + 296 + 4 burned = 100,000 exact!
    const playerSum = wallet(p1) + wallet(p2) + wallet(p3);
    assert.equal(playerSum, 296, 'players spent 44 on 4 tickets and won back all 40 prize pool');
    assert.equal(wallet(owner), 99700, 'organizer wallet unchanged; 4 rake chips left circulation');
    assert.equal(chipBal(`event:${created.id}`), 0, 'event escrow completely paid out');
    assert.equal(chipBal('burn'), 4, '4 Cash Chips burned as rake');
    assert.equal(wallet(owner) + playerSum + chipBal('burn'), 100000, '100% Cash Chip conservation (minted = circulating + burned)');
    t.diagnostic(JSON.stringify({
      bullets: 4, ticketPrice: 11, prizePoolPaid: 40, rakeBurned: 4,
      openPlayersServiceCreditsCents: 1540, organizerFinalWallet: wallet(owner), playerSum,
    }));
  } finally {
    await Promise.all(sockets.filter((s) => s.ws.readyState !== 3).map((s) => s.close()));
    db?.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});

test('cash table 1% rake with min 1 Cash Chip burn and default-ON first-deal Hour 1 service-credit deduction', { timeout: 60000 }, async () => {
  const srv = await startServer({ env: { GGPOKER_BIND: '127.0.0.1', GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const sockets = [];
  let db;
  const post = async (route, token, body) => {
    const r = await srv.post(route, { token, body });
    assert.equal(r.status, 200, `${route}: ${JSON.stringify(r.data)}`);
    return r.data;
  };
  const reg = (login) => post('/api/auth/register', null, { login, nick: login, password: 'first-deal-rake-test' });
  try {
    const admin = await srv.login('admin', 'admin123');
    const owner = await reg('first_deal_org');
    const [p1, p2] = await Promise.all([reg('first_deal_p1'), reg('first_deal_p2')]);

    // 900 membership + 1000 cash setup + 500 Hour 1 (auto-charged on first deal, NO manual /start call!) = 2400 cents.
    await post('/api/admin/marketplace/billing/credits', admin, { userId: owner.user.id, amountCents: 2400, reference: 'first-deal-topup' });
    await post(`${BILLING}/subscribe`, owner.token, { role: 'organizer', idempotencyKey: 'first-deal-sub' });
    for (const p of [p1, p2]) {
      await post(`/api/organizers/${owner.user.id}/knock`, p.token, {message: ''});
      await post(`/api/organizers/me/requests/${p.user.id}/respond`, owner.token, {decision: 'approved'});
      await post(`${CHIPS}/transfer`, owner.token, { organizerId: owner.user.id, toUserId: p.user.id, amount: 500, key: `fd-fund-${p.user.id}` });
    }
    // Create cash table with 1% rake, cap 10, small blinds 5/10 so a checked-down pot of 20 rakes min 1 Cash Chip!
    const cash = await post('/api/tables/host', owner.token, {
      economy: 'organizer', name: 'One Percent Cash', game: 'holdem', seats: 6,
      sb: 5, bb: 10, min_buyin: 200, max_buyin: 500, rakePercent: 1, rakeCap: 10,
      idempotencyKey: 'first-deal-setup',
    });
    // Before any hand is dealt, Hour 1 has NOT been charged yet (500 cents remaining).
    assert.equal((await srv.get(`${BILLING}/me`, { token: owner.token })).data.balance_cents, 500);

    // Seat both players WITHOUT calling /cash/:id/start; first hand dealt auto-charges Hour 1!
    const acted = new Set();
    let endedRake = null;
    for (const [seat, p] of [p1, p2].entries()) {
      const sock = srv.socket(p.token); sockets.push(sock); await sock.opened;
      sock.ws.on('message', (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type !== 'state' || msg.state.id !== cash.id) return;
        const s = msg.state;
        if (s.street === 'ended' && endedRake === null) {
          endedRake = s.rake;
          for (const openSock of sockets) openSock.send({ type: 'sit_out', tableId: cash.id, value: true });
          return;
        }
        const me = s.players.find((pl) => pl.isMe);
        const key = `${s.handId}:${s.turnNo}`;
        if (!me || me.id !== s.actor || acted.has(key)) return;
        acted.add(key);
        sock.send({ type: 'action', tableId: cash.id, action: s.currentBet > me.bet ? 'call' : 'check', amount: 0, handNo: s.handNo, turnNo: s.turnNo });
      });
      sock.send({ type: 'join_table', tableId: cash.id, buyin: 200, seat });
      await sock.next((m) => m.type === 'joined' && m.tableId === cash.id && m.seat === seat);
    }
    await sockets[0].next((m) => m.type === 'state' && m.state.id === cash.id && endedRake !== null, 20000);
    assert.ok(endedRake >= 1, `1% rake on small pot must burn at least 1 Cash Chip, got ${endedRake}`);

    // Hour 1 was automatically deducted on first hand dealt!
    const billAfter = (await srv.get(`${BILLING}/me`, { token: owner.token })).data;
    assert.equal(billAfter.balance_cents, 0, 'Hour 1 (500c) was auto-deducted on first hand dealt');
    assert.equal(billAfter.cash_usage.paid_hours, 1);

    db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
    const burned = db.prepare("SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key='burn'").get(owner.user.id)?.balance || 0;
    assert.equal(burned, endedRake, 'cash-table rake is burned');
  } finally {
    await Promise.all(sockets.filter((s) => s.ws.readyState !== 3).map((s) => s.close()));
    db?.close(); await srv.stop(); fs.rmSync(srv.dataDir, { recursive: true, force: true });
  }
});
