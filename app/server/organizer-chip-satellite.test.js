import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';
import { createOrganizerChips } from './organizer-chips.js';
import { createOrganizerChipEvents } from './organizer-chip-events.js';

const iso = (offsetMs) => new Date(Date.now() + offsetMs).toISOString();

function unitFixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY, login TEXT, nick TEXT, banned INTEGER DEFAULT 0, deleted_at TEXT);
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY, name TEXT, buyin INTEGER, fee INTEGER, starting_stack INTEGER,
      status TEXT, max_players INTEGER, entrants INTEGER DEFAULT 0, start_at TEXT,
      mode TEXT DEFAULT 'STANDARD', bounty INTEGER DEFAULT 0, ticket TEXT DEFAULT '',
      target_tournament_id TEXT, target_buyin INTEGER DEFAULT 0, satellite_auto_end INTEGER DEFAULT 0,
      phase_type TEXT DEFAULT '', enabled INTEGER DEFAULT 1, owner_id INTEGER, private INTEGER DEFAULT 1,
      chip_economy INTEGER DEFAULT 1, play_money INTEGER DEFAULT 0
    );
    CREATE TABLE tourney_regs (tournament_id TEXT, user_id INTEGER, PRIMARY KEY(tournament_id, user_id));
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT);
  `);
  for (const [id, name] of [[1, 'org'], [2, 'p1'], [3, 'p2'], [4, 'p3'], [5, 'p4']]) {
    db.prepare('INSERT INTO users(id,login,nick) VALUES (?,?,?)').run(id, name, name);
  }
  const chips = createOrganizerChips({ db });
  const events = createOrganizerChipEvents({ db, chips });
  db.prepare('INSERT INTO organizer_chip_accounts VALUES (?,?,?)').run(1, 'wallet:1', 10_000);
  for (const uid of [2, 3, 4, 5]) db.prepare('INSERT INTO organizer_chip_accounts VALUES (?,?,?)').run(1, `wallet:${uid}`, 2000);
  db.prepare(`INSERT INTO tournaments(id,name,buyin,fee,starting_stack,status,max_players,start_at,mode,owner_id)
    VALUES ('target','Chip Major',500,50,10000,'registering',10,?,'STANDARD',1)`).run(iso(7_200_000));
  db.prepare(`INSERT INTO tournaments(id,name,buyin,fee,starting_stack,status,max_players,start_at,mode,target_tournament_id,target_buyin,satellite_auto_end,owner_id)
    VALUES ('sat','Chip Sat',300,30,5000,'registering',10,?,'SATELLITE','target',550,1,1)`).run(iso(3_600_000));
  return { db, chips, events };
}

test('multi-seat Cash Chip satellite funds two locked seats and awards remainder with zero escrow burned', () => {
  const { db, chips, events } = unitFixture();
  for (const uid of [2, 3, 4, 5]) {
    const tk = events.issueTicket({ userId: uid, tournamentId: 'sat', idempotencyKey: `t-${uid}` });
    events.redeemTicket({ userId: uid, ticketId: tk.id });
  }
  const started = events.startEvent({ organizerId: 1, tournamentId: 'sat' });
  assert.equal(started.prize_pool, 1200);
  // 3rd place bubble receives 100 remainder Cash Chips; top 2 receive locked 550 target seats.
  events.award({ organizerId: 1, tournamentId: 'sat', userId: 4, amount: 100, payoutId: 'place:3' });
  const s1 = events.awardTargetSeat({ organizerId: 1, tournamentId: 'sat', userId: 2 });
  const s2 = events.awardTargetSeat({ organizerId: 1, tournamentId: 'sat', userId: 3 });
  assert.equal(s1.outcome, 'seat');
  assert.equal(s2.outcome, 'seat');
  assert.equal(events.escrowBalance({ organizerId: 1, tournamentId: 'sat' }), 0);
  assert.equal(events.burnRemainder({ organizerId: 1, tournamentId: 'sat' }).burned, 0);
  assert.equal(chips.balance(1, 4), 2000 - 330 + 100);
  assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('target').entrants, 2);
  assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=1 AND account_key=?').get('event:target').balance, 1100);
  assert.throws(() => events.unregisterTicket({ userId: 2, ticketId: s1.ticketId }), (err) => err.code === 'satellite_ticket_locked');
  db.close();
});

test('Cash Chip satellite cashes out seat value when target cancels or winner is already registered (no deadlock)', () => {
  const { db, chips, events } = unitFixture();
  // Player 2 is already registered for the target; Player 3 wins when target is later cancelled.
  const pre = events.issueTicket({ userId: 2, tournamentId: 'target', idempotencyKey: 'pre-target' });
  events.redeemTicket({ userId: 2, ticketId: pre.id });
  for (const uid of [2, 3, 4, 5]) {
    const tk = events.issueTicket({ userId: uid, tournamentId: 'sat', idempotencyKey: `s-${uid}` });
    events.redeemTicket({ userId: uid, ticketId: tk.id });
  }
  events.startEvent({ organizerId: 1, tournamentId: 'sat' });
  const before2 = chips.balance(1, 2);
  const res2 = events.awardTargetSeat({ organizerId: 1, tournamentId: 'sat', userId: 2 });
  assert.equal(res2.applied, true);
  assert.equal(res2.outcome, 'cashout');
  assert.equal(chips.balance(1, 2), before2 + 550);
  // Idempotent retry does not pay twice.
  assert.equal(events.awardTargetSeat({ organizerId: 1, tournamentId: 'sat', userId: 2 }).applied, false);
  assert.equal(chips.balance(1, 2), before2 + 550);

  // Cancel target while satellite is running; Player 3 also receives cashout cleanly.
  events.cancelEvent({ organizerId: 1, tournamentId: 'target' });
  const before3 = chips.balance(1, 3);
  const res3 = events.awardTargetSeat({ organizerId: 1, tournamentId: 'sat', userId: 3 });
  assert.equal(res3.applied, true);
  assert.equal(res3.outcome, 'cashout');
  assert.equal(chips.balance(1, 3), before3 + 550);
  db.close();
});

test('Cash Chip satellite startEvent refunds over-limit excluded entrants before locking escrow', () => {
  const { db, chips, events } = unitFixture();
  for (const uid of [2, 3, 4]) {
    const tk = events.issueTicket({ userId: uid, tournamentId: 'sat', idempotencyKey: `ex-${uid}` });
    events.redeemTicket({ userId: uid, ticketId: tk.id });
  }
  const beforeExcluded = chips.balance(1, 4);
  const started = events.startEvent({ organizerId: 1, tournamentId: 'sat', excludeUserIds: new Set([4]) });
  assert.equal(started.entrants, 2);
  assert.equal(started.prize_pool, 600);
  assert.equal(chips.balance(1, 4), beforeExcluded + 330, 'excluded over-limit entrant refunded full buyin + fee');
  assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('sat').entrants, 2);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get('sat').n, 2);
  db.close();
});

test('live Cash Chip satellite enforces GG funding, pays bubble remainder, locks winner seat, and refunds underfilled runs', async () => {
  const srv = await startServer({ env: { GGPOKER_USAGE_BILLING: 'enforce', GGPOKER_ORGANIZER_CHIPS: 'enforce' } });
  const sockets = [];
  let db;
  const post = async (route, token, body) => {
    const res = await srv.post(route, { token, body });
    assert.equal(res.status, 200, JSON.stringify(res.data));
    return res.data;
  };
  const bill = '/api/marketplace/billing', chipsApi = '/api/marketplace/chips';
  try {
    const admin = await srv.login('admin', 'admin123');
    const users = [];
    for (const login of ['csat_owner', 'csat_other', 'csat_p1', 'csat_p2']) {
      users.push(await post('/api/auth/register', null, { login, nick: login, password: 'satellite-test-password' }));
    }
    const [owner, other, first, second] = users;
    for (const [i, user] of [owner, other].entries()) {
      await post('/api/admin/marketplace/billing/credits', admin, { userId: user.user.id, amountCents: 10000, reference: `csat-bill-${i}` });
      await post(`${bill}/subscribe`, user.token, { role: 'organizer', idempotencyKey: `csat-member-${i}` });
    }
    const playTarget = await post('/api/tournaments/host', owner.token, {
      economy: 'play_money', name: 'Play Major', mode: 'STANDARD', buyin: 500, fee: 50,
      starting_stack: 10000, blind_speed: 5, late_reg: 0, max_players: 10, start_at: iso(7_200_000),
    });
    const target = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Chip Major', mode: 'STANDARD', buyin: 500, fee: 50,
      starting_stack: 10000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(7_200_000), idempotencyKey: 'csat-target',
    });
    const otherTarget = await post('/api/tournaments/host', other.token, {
      economy: 'organizer', name: 'Other Major', mode: 'STANDARD', buyin: 500, fee: 50,
      starting_stack: 10000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(7_200_000), idempotencyKey: 'csat-other-target',
    });

    // Reject cross-organizer, Play Money target, and underfunded max_players cap.
    const cross = await srv.post('/api/tournaments/host', { token: owner.token, body: {
      economy: 'organizer', name: 'Cross sat', mode: 'SATELLITE', buyin: 350, fee: 35,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: otherTarget.id, idempotencyKey: 'csat-cross',
    } });
    assert.equal(cross.status, 400);
    const playReject = await srv.post('/api/tournaments/host', { token: owner.token, body: {
      economy: 'organizer', name: 'Play target sat', mode: 'SATELLITE', buyin: 350, fee: 35,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: playTarget.id, idempotencyKey: 'csat-play',
    } });
    assert.equal(playReject.status, 400);
    const underfunded = await srv.post('/api/tournaments/host', { token: owner.token, body: {
      economy: 'organizer', name: 'Tiny sat', mode: 'SATELLITE', buyin: 100, fee: 10,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 4,
      start_at: iso(3_600_000), target_tournament_id: target.id, idempotencyKey: 'csat-underfunded',
    } });
    assert.equal(underfunded.status, 400);
    assert.match(underfunded.data.error, /needs 6 entries/i);

    // Host valid satellite: buyin 350 × 2 players = 700 pool -> 1 seat (550) + 150 remainder to 2nd place!
    const satellite = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Chip Major Satellite', mode: 'SATELLITE', buyin: 350, fee: 35,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: target.id, idempotencyKey: 'csat-main',
    });
    const detail = (await srv.get(`/api/tournaments/${satellite.id}`, { token: owner.token })).data;
    assert.equal(detail.tournament.target_tournament_id, target.id);
    assert.equal(detail.tournament.target_buyin, 550);
    assert.equal(detail.tournament.payout_curve, 'gg');
    assert.equal(detail.tournament.ticket, 'Chip Major');

    for (const [i, player] of [first, second].entries()) {
      const ticket = await post(`${chipsApi}/tickets`, owner.token, { tournamentId: satellite.id, key: `csat-tk-${i}` });
      await post(`${chipsApi}/tickets/${ticket.id}/transfer`, owner.token, { toUserId: player.user.id, key: `csat-tx-${i}` });
      await post(`${chipsApi}/tickets/${ticket.id}/redeem`, player.token, {});
    }
    db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    // The hosted satellite would break at :55 like any organizer event. With a chopped first hand, a run in
    // those minutes outlasts the 60 s wait below, so this satellite has no break.
    db.prepare('UPDATE tournaments SET start_at=?, break_len_min=0 WHERE id=?').run(iso(-1000), satellite.id);
    const play = await post(`/api/tournaments/${satellite.id}/play`, first.token, {});
    assert.ok(play.tableId);

    for (const player of [first, second]) {
      const socket = srv.socket(player.token); sockets.push(socket); await socket.opened;
      const acted = new Set();
      socket.ws.on('message', (raw) => {
        const message = JSON.parse(String(raw)), table = message.state;
        if (message.type !== 'state' || table.id !== play.tableId) return;
        const me = table.players.find((p) => p.isMe), key = `${table.handNo}:${table.turnNo}`;
        if (!me || me.id !== table.actor || acted.has(key)) return;
        acted.add(key);
        socket.send({ type: 'action', tableId: play.tableId, action: 'allin', handNo: table.handNo, turnNo: table.turnNo });
      });
      socket.send({ type: 'join_table', tableId: play.tableId, rejoin: true });
    }

    let status = 'running';
    for (let i = 0; i < 600 && status !== 'completed'; i++) {
      status = db.prepare('SELECT status FROM tournaments WHERE id=?').get(satellite.id).status;
      if (status !== 'completed') await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.equal(status, 'completed', 'Cash Chip satellite settles to completion');

    const winnerId = db.prepare('SELECT user_id FROM tourney_regs WHERE tournament_id=?').get(target.id).user_id;
    const loserId = winnerId === first.user.id ? second.user.id : first.user.id;
    const targetTicket = db.prepare('SELECT * FROM organizer_chip_tickets WHERE tournament_id=? AND holder_id=?').get(target.id, winnerId);
    assert.equal(targetTicket.state, 'redeemed');
    assert.equal(targetTicket.price, 550);
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `event:${target.id}`).balance, 550);
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `event:${satellite.id}`).balance, 0);
    // 2nd place received the 150 Cash Chip remainder (zero chips burned!).
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${loserId}`).balance, 150);
    const burnedRemainder = db.prepare("SELECT COUNT(*) n FROM organizer_chip_journals WHERE organizer_id=? AND kind='event_remainder' AND reference=?").get(owner.user.id, `event:${satellite.id}:remainder`).n;
    assert.equal(burnedRemainder, 0, 'zero prize-pool Cash Chips burned');
    const winner = winnerId === first.user.id ? first : second;
    assert.equal((await srv.post(`${chipsApi}/tickets/${targetTicket.id}/unregister`, { token: winner.token, body: {} })).status, 409);

    // Underfilled Cash Chip satellite (buyin 200, needs 3 entries for 550 seat, only 2 registered) auto-cancels and refunds both players.
    const shortSat = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Underfilled Sat', mode: 'SATELLITE', buyin: 200, fee: 20,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: target.id, idempotencyKey: 'csat-short',
    });
    for (const [i, player] of [first, second].entries()) {
      const tk = await post(`${chipsApi}/tickets`, owner.token, { tournamentId: shortSat.id, key: `short-tk-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/transfer`, owner.token, { toUserId: player.user.id, key: `short-tx-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/redeem`, player.token, {});
    }
    const loserBeforeRefund = db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${loserId}`).balance;
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(iso(-1000), shortSat.id);
    const cancelRes = await srv.post(`/api/tournaments/${shortSat.id}/play`, { token: first.token, body: {} });
    assert.equal(cancelRes.status, 409);
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(shortSat.id).status, 'cancelled');
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${loserId}`).balance, loserBeforeRefund + 220);

    // The reserved `target_stack:` label would turn an organizer event into a house target-stack satellite.
    for (const [i, economy] of ['organizer', 'play_money'].entries()) {
      const reserved = await srv.post('/api/tournaments/host', { token: owner.token, body: {
        economy, name: 'Reserved label sat', mode: 'SATELLITE', buyin: 350, fee: 35, ticket: ' Target_Stack:1800',
        starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
        start_at: iso(3_600_000), target_tournament_id: target.id, idempotencyKey: `csat-reserved-${i}`,
      } });
      assert.equal(reserved.status, 400, `${economy} refuses a reserved ticket label`);
      assert.match(reserved.data.error, /reserved/i);
    }

    // A funded satellite whose target is cancelled before it starts is cancelled and refunded at start.
    const goneTarget = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Gone Major', mode: 'STANDARD', buyin: 500, fee: 50,
      starting_stack: 10000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(7_200_000), idempotencyKey: 'csat-gone-target',
    });
    const orphanSat = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Orphan Sat', mode: 'SATELLITE', buyin: 350, fee: 35,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: goneTarget.id, idempotencyKey: 'csat-orphan',
    });
    for (const [i, player] of [first, second].entries()) {
      const tk = await post(`${chipsApi}/tickets`, owner.token, { tournamentId: orphanSat.id, key: `orphan-tk-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/transfer`, owner.token, { toUserId: player.user.id, key: `orphan-tx-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/redeem`, player.token, {});
    }
    const wallet = (id) => db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `wallet:${id}`).balance;
    const before = [wallet(first.user.id), wallet(second.user.id)];
    assert.equal((await srv.del(`/api/tournaments/host/${encodeURIComponent(goneTarget.id)}`, { token: owner.token })).status, 200);
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(iso(-1000), orphanSat.id);
    const orphanRes = await srv.post(`/api/tournaments/${orphanSat.id}/play`, { token: first.token, body: {} });
    assert.equal(orphanRes.status, 409);
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(orphanSat.id).status, 'cancelled');
    assert.deepEqual([wallet(first.user.id), wallet(second.user.id)], before.map((b) => b + 385), 'each entry refunded buy-in + fee');
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `event:${orphanSat.id}`).balance, 0);

    // When one of two registrants is already seated at four live tournament tables, the seatable field
    // drops below minimumField and the Cash Chip satellite cancels and refunds both entries instead of starting.
    const fillerIds = [];
    for (let i = 0; i < 4; i++) {
      const filler = await post('/api/tournaments/host', other.token, {
        economy: 'play_money', name: `Busy Table ${i + 1}`, mode: 'STANDARD', buyin: 0, fee: 0,
        starting_stack: 10000, blind_speed: 60, late_reg: 0, max_players: 6, start_at: iso(3_600_000),
      });
      fillerIds.push(filler.id);
      const { invite } = await post(`/api/tournaments/${filler.id}/invite`, other.token, {});
      await post(`/api/tournaments/${filler.id}/register`, first.token, { invite });
      await post(`/api/tournaments/${filler.id}/register`, second.token, { invite });
      db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(iso(-1000), filler.id);
      await post(`/api/tournaments/${filler.id}/play`, first.token, {});
    }
    const overLimitSat = await post('/api/tournaments/host', owner.token, {
      economy: 'organizer', name: 'Four-Table Limit Sat', mode: 'SATELLITE', buyin: 350, fee: 35,
      starting_stack: 5000, blind_speed: 5, late_reg: 0, max_players: 10,
      start_at: iso(3_600_000), target_tournament_id: target.id, idempotencyKey: 'csat-overlimit',
    });
    for (const [i, player] of [first, second].entries()) {
      const tk = await post(`${chipsApi}/tickets`, owner.token, { tournamentId: overLimitSat.id, key: `ol-tk-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/transfer`, owner.token, { toUserId: player.user.id, key: `ol-tx-${i}` });
      await post(`${chipsApi}/tickets/${tk.id}/redeem`, player.token, {});
    }
    const beforeLimit = [wallet(first.user.id), wallet(second.user.id)];
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(iso(-1000), overLimitSat.id);
    const limitRes = await srv.post(`/api/tournaments/${overLimitSat.id}/play`, { token: first.token, body: {} });
    assert.equal(limitRes.status, 409);
    assert.equal(db.prepare('SELECT status FROM tournaments WHERE id=?').get(overLimitSat.id).status, 'cancelled');
    assert.deepEqual([wallet(first.user.id), wallet(second.user.id)], beforeLimit.map((b) => b + 385), 'both entries refunded when over-limit players leave field below minimum');
    assert.equal(db.prepare('SELECT balance FROM organizer_chip_accounts WHERE organizer_id=? AND account_key=?').get(owner.user.id, `event:${overLimitSat.id}`).balance, 0);
  } finally {
    await Promise.all(sockets.map((socket) => socket.close()));
    db?.close();
    await srv.stop();
  }
});
