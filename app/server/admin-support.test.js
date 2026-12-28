// SPDX-License-Identifier: AGPL-3.0-only
import './test-helpers.js'; // First: it gives db.js a data folder of its own.
import { createIssueLimits } from './control-issue.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createAdminSupportRoutes } from './admin-support.js';
import { createOrganizerBilling } from './organizer-billing.js';
import { createOrganizerChips } from './organizer-chips.js';
import { createOrganizerClubs } from './organizer-clubs.js';
import { createOrganizerFunding } from './organizer-funding.js';
import { createOrganizerChipSpin } from './organizer-chip-spin.js';
import { createOrganizerSessionCredit } from './organizer-session-credit.js';
import { ensureMarketplaceSchema } from './marketplace.js';
import { initSundayCrown } from './sunday-crown.js';
import { PokerTable } from './table.js';
import { syncBlindClock } from './tournament-clock.js';
import { TournamentRoom } from './tournament-room.js';

class FakeFlightTable {
  constructor(id, seats = 6) {
    this.cfg = { id, seats, name: `Flight ${id}`, game: 'holdem' };
    this.players = [];
    this.handNo = 1;
    this.inHand = false;
    this.street = 'idle';
    this.pot = 0;
  }
  occupiedSeats() { return this.players.map((player, index) => ({ index, player })); }
  humans() { return this.players.filter((p) => !p.isBot); }
  seatOf(id) {
    const index = this.players.findIndex((p) => p.id === id);
    return index >= 0 ? { index, player: this.players[index] } : null;
  }
  sit(player, seat, stack) {
    this.players.push({ ...player, stack: stack ?? 1000, inHand: false, away: false, sittingOut: false });
    return { ok: true, seat: this.players.length - 1 };
  }
  stand(id) {
    const idx = this.players.findIndex((p) => p.id === id);
    if (idx < 0) return { ok: false };
    const [player] = this.players.splice(idx, 1);
    return { ok: true, stack: player.stack };
  }
  handInProgress() { return this.inHand; }
  maybeStart() {}
}

function makeHarness(t) {
  let nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());

  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nick TEXT NOT NULL,
      email TEXT DEFAULT '', avatar TEXT DEFAULT '', country TEXT DEFAULT '',
      banned INTEGER DEFAULT 0, chat_muted INTEGER DEFAULT 0, is_admin INTEGER DEFAULT 0, staff_role TEXT,
      balance INTEGER DEFAULT 100000, play_chips INTEGER DEFAULT 0, tickets INTEGER DEFAULT 0,
      xp INTEGER DEFAULT 0, vip_level INTEGER DEFAULT 1, vip_points INTEGER DEFAULT 0, gems INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now')), last_login TEXT, deleted_at TEXT
    );
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);
    CREATE TABLE audit_log (id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, kind TEXT NOT NULL,
      currency TEXT DEFAULT 'USD', amount INTEGER NOT NULL, balance_after INTEGER, memo TEXT,
      reference TEXT, tournament_id TEXT, created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT, reporter_id INTEGER NOT NULL, target_id INTEGER NOT NULL,
      reason TEXT NOT NULL, detail TEXT DEFAULT '', hand_id TEXT, status TEXT NOT NULL DEFAULT 'open',
      created_at TEXT DEFAULT (datetime('now')), resolved_at TEXT
    );
    CREATE TABLE hands (
      id INTEGER PRIMARY KEY AUTOINCREMENT, hand_id TEXT, hand_no INTEGER, table_id TEXT,
      table_name TEXT, game TEXT, board TEXT, pot INTEGER, players TEXT, result TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE direct_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
      body TEXT NOT NULL, created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE chat_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, nick TEXT, table_id TEXT,
      channel TEXT, message TEXT, created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE tables (
      id TEXT PRIMARY KEY, name TEXT, game TEXT, sb INTEGER DEFAULT 10, bb INTEGER DEFAULT 20,
      seats INTEGER DEFAULT 6, owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0,
      chip_economy INTEGER DEFAULT 0, enabled INTEGER DEFAULT 1
    );
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY, name TEXT, game TEXT DEFAULT 'holdem', buyin INTEGER DEFAULT 1000,
      fee INTEGER DEFAULT 100, gtd INTEGER DEFAULT 5000, starting_stack INTEGER DEFAULT 10000,
      blind_speed INTEGER DEFAULT 8, late_reg INTEGER DEFAULT 60, entrants INTEGER DEFAULT 0,
      start_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'registering', format TEXT DEFAULT 'NLH',
      owner_id INTEGER, private INTEGER DEFAULT 0, play_money INTEGER DEFAULT 0,
      chip_economy INTEGER DEFAULT 0, max_players INTEGER, enabled INTEGER DEFAULT 1
    );
    CREATE TABLE tourney_regs (
      tournament_id TEXT NOT NULL, user_id INTEGER NOT NULL, entry_id TEXT,
      created_at TEXT DEFAULT (datetime('now')), PRIMARY KEY (tournament_id, user_id)
    );
    CREATE TABLE contributor_submissions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, status TEXT);
    CREATE TABLE club_entry_orders (id TEXT PRIMARY KEY, organizer_id INTEGER, user_id INTEGER, fee_cents INTEGER, status TEXT, created_at TEXT DEFAULT (datetime('now')));
    CREATE TABLE nervixpay_user_connections (user_id INTEGER PRIMARY KEY, status TEXT, credential_expires_at TEXT);
    CREATE TABLE organizer_funding_provider_links (
      request_id TEXT PRIMARY KEY, organizer_id INTEGER NOT NULL, merchant_id TEXT NOT NULL, link_id TEXT NOT NULL
    );

    INSERT INTO users (id, login, nick, email, is_admin, tickets, balance) VALUES
      (1, 'admin', 'Owner Admin', 'owner@op.test', 1, 0, 100000),
      (2, 'org', 'Club Host', 'org@op.test', 0, 0, 50000),
      (3, 'player', 'Hero Player', 'hero@op.test', 0, 0, 50000);
    INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ('hash-1', 3, '2027-01-01T00:00:00.000Z');
    INSERT INTO reports (reporter_id, target_id, reason, status) VALUES (3, 2, 'Slowroll', 'open');
    INSERT INTO tables (id, name, game, owner_id, private, chip_economy) VALUES ('tbl-1', 'Alpha Cash', 'holdem', 2, 1, 1);
    INSERT INTO tournaments (id, name, buyin, fee, entrants, start_at, status, play_money) VALUES
      ('tr-reg', 'Registering Tourney', 1000, 100, 1, '2026-12-12T12:00:00.000Z', 'registering', 0),
      ('tr-run', 'Running Tourney', 1000, 100, 2, '2026-12-10T11:00:00.000Z', 'running', 0);
    INSERT INTO tourney_regs (tournament_id, user_id, entry_id) VALUES ('tr-reg', 3, 'entry-3');
  `);

  const billing = createOrganizerBilling({ db, now: () => nowMs, mode: 'enforce' });
  ensureMarketplaceSchema(db);
  const organizerChips = createOrganizerChips({ db, now: () => nowMs });
  createOrganizerClubs({ db, now: () => nowMs });
  const organizerFunding = createOrganizerFunding({ db, chips: organizerChips, now: () => nowMs });
  const organizerChipSpin = createOrganizerChipSpin({ db, chips: organizerChips });
  const organizerSessionCredit = createOrganizerSessionCredit({ db, chips: organizerChips, funding: organizerFunding, now: () => nowMs });
  initSundayCrown(db);

  // Give organizer 2 chips + active membership + approved member 3 for stuck-flow tests
  db.prepare("INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at) VALUES (2, 'organizer', 1, '2027-01-01T00:00:00.000Z')").run();
  db.prepare("INSERT INTO organizer_club_members (organizer_id, user_id, status, message, created_at, updated_at) VALUES (2, 3, 'approved', '', '2026-12-10T10:00:00.000Z', '2026-12-10T10:00:00.000Z')").run();
  db.exec('BEGIN IMMEDIATE');
  organizerChips.grantMembership({ organizerId: 2, reference: 'init-mem-1' });
  db.exec('COMMIT');

  const liveTable = new FakeFlightTable('tbl-1');
  liveTable.sit({ id: 3, nick: 'Hero Player', isBot: false }, 0, 2000);
  const liveTables = new Map([['tbl-1', { table: liveTable, clients: new Set([{}, {}]) }]]);

  const room = new TournamentRoom({
    id: 'tr-run',
    seats: 6,
    tournament: { id: 'tr-run', name: 'Running Tourney', blinds: { sb: 10, bb: 20 }, levelStartedAt: nowMs - 20_000, blindSpeedMin: 8 },
    ops: {
      table: (fid) => liveTables.get(fid)?.table || null,
      createTable: ({ tableId }) => {
        const ft = new FakeFlightTable(tableId);
        liveTables.set(tableId, { table: ft, clients: new Set([{}]) });
        return ft;
      },
      broadcast: () => {},
      db,
    },
  });
  const flightTable = room.ensureFlight(1);
  const tournamentRooms = new Map([['tr-run', room]]);

  const notifications = [];
  const systemLines = [];
  const cashedOut = [];
  const refundedEntries = [];
  let crownPublishedCalls = 0;

  let lastRes = null;
  const json = (res, status, data) => { lastRes = { status, data }; res.status = status; res.data = data; };
  const adminActor = { id: 1, login: 'admin', nick: 'Owner Admin', is_admin: 1 };

  const handler = createAdminSupportRoutes({
    db,
    issue: createIssueLimits({ db }),
    isConfirmed: () => true,
    publicUser: (u) => ({ id: u.id, login: u.login, nick: u.nick, email: u.email, balance: u.balance, tickets: u.tickets, banned: !!u.banned, chat_muted: !!u.chat_muted, is_admin: !!u.is_admin }),
    liveTables,
    tournamentRooms,
    roomOwner: { save: () => ({ ok: true }) },
    cashOutSeat: (tbl, uid, reason) => { cashedOut.push({ tableId: tbl.cfg.id, uid, reason }); tbl.stand(uid); },
    refundTournamentEntry: (uid, tr) => {
      refundedEntries.push({ uid, tournamentId: tr.id });
      db.prepare('DELETE FROM tourney_regs WHERE tournament_id = ? AND user_id = ?').run(tr.id, uid);
      db.prepare('UPDATE tournaments SET entrants = MAX(0, entrants - 1) WHERE id = ?').run(tr.id);
    },
    bountyMode: () => false,
    bounties: null,
    chatService: {
      addSystemLine: (tableId, text) => {
        systemLines.push({ tableId, text });
        return { tableId, text };
      },
    },
    notifyUser: (uid, payload) => notifications.push({ uid, payload }),
    billing,
    organizerChips,
    organizerFunding,
    organizerFundingProviders: {
      forOrganizer: () => ({
        disableLink: async () => ({ ok: true }),
        clearance: async (row) => ({
          status: 'terminal_unpaid',
          mode: 'live',
          merchantId: '11111111-1111-4111-8111-111111111111',
          paymentLinkId: row.paymentLinkId,
        }),
      }),
    },
    organizerChipSpin,
    nervixPayConnections: null,
    publishSundayCrowns: () => { crownPublishedCalls += 1; },
    bjHands: new Map([[3, { bet: 250 }]]),
    crashRounds: new Map([['c1', { status: 'live' }]]),
    json,
    requireAdmin: () => adminActor,
    readBody: async (req) => req.body || {},
    now: () => nowMs,
  });

  async function call(method, path, body = undefined) {
    lastRes = null;
    const req = { method, body };
    const res = {};
    const url = new URL(`http://127.0.0.1${path}`);
    const handled = await handler(req, res, url);
    return { handled, status: lastRes?.status ?? res.status, data: lastRes?.data ?? res.data };
  }

  return {
    db, call, room, flightTable, liveTable, liveTables, organizerChips, organizerFunding, organizerSessionCredit,
    notifications, systemLines, cashedOut, refundedEntries,
    getCrownCalls: () => crownPublishedCalls,
    advanceMs: (ms) => { nowMs += ms; },
    getNow: () => nowMs,
  };
}

test('attention queue, Player 360 dossier, typed tickets grant/revoke, and direct messaging work', async (t) => {
  const h = makeHarness(t);

  const attn = await h.call('GET', '/api/admin/attention');
  assert.equal(attn.status, 200);
  assert.equal(attn.data.openReports, 1);
  assert.equal(attn.data.activeOrganizers, 1);
  assert.equal(attn.data.activeBlackjackHands, 1);
  assert.equal(attn.data.activeCrashRounds, 1);

  const details = await h.call('GET', '/api/admin/users/3/details');
  assert.equal(details.status, 200);
  assert.equal(details.data.activeSessionsCount, 1);
  assert.equal(details.data.liveSeats.length, 1);
  assert.equal(details.data.tournamentsRegistered.length, 1);
  assert.equal(details.data.reports.length, 1);

  // Grant value ticket -> user.tickets increments + transaction + user_tickets row
  const granted = await h.call('POST', '/api/admin/users/3/tickets', {
    action: 'grant',
    kind: 'value',
    value: 2500,
    reason: 'Bug compensation ticket',
  });
  assert.equal(granted.status, 200);
  assert.equal(granted.data.ticket.kind, 'value');
  assert.equal(granted.data.ticket.value, 2500);
  assert.equal(h.db.prepare('SELECT tickets FROM users WHERE id = 3').get().tickets, 1);

  // Revoke ticket -> user.tickets decrements + state=expired
  const revoked = await h.call('POST', '/api/admin/users/3/tickets', {
    action: 'revoke',
    ticketId: granted.data.ticket.id,
    reason: 'Issued duplicate by mistake',
  });
  assert.equal(revoked.status, 200);
  assert.equal(h.db.prepare('SELECT tickets FROM users WHERE id = 3').get().tickets, 0);
  assert.equal(h.db.prepare('SELECT state FROM user_tickets WHERE id = ?').get(granted.data.ticket.id).state, 'expired');

  // Direct message -> stored in direct_messages & notified via push
  const dm = await h.call('POST', '/api/admin/users/3/message', { message: 'Hello from support, check your tickets!' });
  assert.equal(dm.status, 200);
  assert.equal(h.db.prepare('SELECT body FROM direct_messages WHERE id = ?').get(dm.data.messageId).body, 'Hello from support, check your tickets!');
  assert.equal(h.notifications.length, 1);
  assert.equal(h.notifications[0].uid, 3);
});

test('live cash table control kicks players and broadcasts table announcements', async (t) => {
  const h = makeHarness(t);

  const live = await h.call('GET', '/api/admin/tables/tbl-1/live');
  assert.equal(live.status, 200);
  assert.equal(live.data.live.running, true);
  assert.equal(live.data.live.seated.length, 1);

  const ann = await h.call('POST', '/api/admin/live/tbl-1/announce', { message: 'Server restart in 10 minutes' });
  assert.equal(ann.status, 200);
  assert.equal(h.systemLines[0].tableId, 'tbl-1');
  assert.ok(h.systemLines[0].text.includes('[Admin]'));

  const kick = await h.call('POST', '/api/admin/live/tbl-1/kick', { userId: 3, reason: 'Seat freeze recovery' });
  assert.equal(kick.status, 200);
  assert.equal(h.cashedOut.length, 1);
  assert.equal(h.liveTable.seatOf(3), null);
});

test('TournamentRoom pauseByAdmin/resumeByAdmin holds table, shifts level clock, and tournament control routes work', async (t) => {
  const h = makeHarness(t);

  // Direct room pause/resume + clock shift + PokerTable.tick freeze check
  h.room.tournament.level = 7;
  h.room.tournament.blindEvery = 1;
  const tbl = new PokerTable({ id: 'tr-run:f99', name: 'Tick Check', game: 'holdem', sb: 10, bb: 20, min_buyin: 1000, max_buyin: 1000, seats: 6, speed: 'Normal' });
  tbl.tournament = h.room.tournament;

  const beforeStart = h.room.tournament.levelStartedAt;
  const paused = await h.call('POST', '/api/admin/tournaments/tr-run/pause', { reason: 'Investigating hand disconnect' });
  assert.equal(paused.status, 200);
  assert.equal(h.room.adminPaused, true);
  assert.equal(h.flightTable.roomPaused(), true);

  // Advancing 2 minutes (past 2 level intervals) must freeze blind level & keep numeric return value 7
  h.advanceMs(120_000);
  const pausedNow = h.getNow();
  assert.equal(h.room.syncLevel(pausedNow), 7);
  assert.equal(syncBlindClock(h.room.tournament, pausedNow), 7);
  tbl.tick(pausedNow);
  assert.equal(h.room.tournament.level, 7);
  assert.equal(h.room.tournament.levelStartedAt, beforeStart);

  // Resuming shifts levelStartedAt by +120s so remaining time in level 7 is preserved
  const resumed = await h.call('POST', '/api/admin/tournaments/tr-run/resume');
  assert.equal(resumed.status, 200);
  assert.equal(h.room.adminPaused, false);
  assert.equal(h.flightTable.roomPaused(), false);
  assert.equal(h.room.tournament.level, 7);
  assert.equal(h.room.tournament.levelStartedAt, beforeStart + 120_000);

  // Control inspect, announce, and single-player unregister on registering tournament
  const ctrl = await h.call('GET', '/api/admin/tournaments/tr-reg/control');
  assert.equal(ctrl.status, 200);
  assert.equal(ctrl.data.entrants.length, 1);

  const bcast = await h.call('POST', '/api/admin/tournaments/tr-run/announce', { message: 'Break in 2 minutes' });
  assert.equal(bcast.status, 200);
  assert.equal(bcast.data.delivered, 1);

  const unreg = await h.call('POST', '/api/admin/tournaments/tr-reg/unregister', { userId: 3, reason: 'Player requested cancel before start' });
  assert.equal(unreg.status, 200);
  assert.equal(h.refundedEntries.length, 1);
  assert.equal(h.db.prepare("SELECT entrants FROM tournaments WHERE id = 'tr-reg'").get().entrants, 0);

  // Sunday Crown overview + publish trigger
  const sc = await h.call('GET', '/api/admin/sunday-crown');
  assert.equal(sc.status, 200);
  const scPub = await h.call('POST', '/api/admin/sunday-crown/publish');
  assert.equal(scPub.status, 200);
  assert.equal(h.getCrownCalls(), 1);
});

test('all 4 actionable stuck-flow resolution routes resolve stalled Cash Chip flows cleanly', async (t) => {
  const h = makeHarness(t);
  const ts = new Date(h.getNow()).toISOString();
  const fr1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const fr2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const sc1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
  const link2 = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

  // 1. Stuck session credit (reclaims borrower wallet chips and cancels)
  h.organizerChips.transfer({ organizerId: 2, fromUserId: 2, toUserId: 3, amount: 600, idempotencyKey: 'sc-fund' });
  h.db.prepare(`INSERT INTO organizer_funding_requests (id, reference, organizer_id, user_id, amount, idempotency_key, state, created_at, updated_at)
    VALUES (?, 'ref-fr1', 2, 3, 1000, 'ik-fr1', 'credited', ?, ?)`).run(fr1, ts, ts);
  h.db.prepare(`INSERT INTO organizer_session_credits (id, funding_request_id, organizer_id, user_id, amount, fee_cents, reference, state, created_at, updated_at)
    VALUES (?, ?, 2, 3, 1000, 100, 'ref-sc1', 'active', ?, ?)`).run(sc1, fr1, ts, ts);

  const scRes = await h.call('POST', `/api/admin/marketplace/chips/session-credits/${sc1}/resolve`, {
    action: 'cancel',
    reason: 'Operator manually resolved overdue session credit',
  });
  assert.equal(scRes.status, 200);
  assert.equal(scRes.data.state, 'declined');
  assert.equal(scRes.data.reclaimed, 600);
  assert.equal(h.organizerChips.balance(2, 3), 0);

  // 2. Stuck Cash Chip session close when player is no longer seated at live table
  h.liveTables.delete('tbl-1');
  h.organizerChips.transfer({ organizerId: 2, fromUserId: 2, toUserId: 3, amount: 400, idempotencyKey: 'seat-fund-1' });
  h.organizerChips.openSeat({ organizerId: 2, userId: 3, tableId: 'tbl-1', sessionId: 'cs-stuck-1', amount: 400 });
  const closeRes = await h.call('POST', '/api/admin/marketplace/chips/sessions/cs-stuck-1/close', {
    reason: 'Force closing orphaned Cash Chip session',
  });
  assert.equal(closeRes.status, 200);
  assert.equal(h.organizerChips.balance(2, 3), 400);
  assert.equal(h.db.prepare("SELECT status FROM organizer_chip_sessions WHERE session_id = 'cs-stuck-1'").get().status, 'closed');

  // 3. Stuck offered funding request cancel (verified terminal_unpaid via provider clearance)
  h.db.prepare(`INSERT INTO organizer_funding_requests (id, reference, organizer_id, user_id, amount, idempotency_key, state, fee_cents, checkout_started, payment_link_id, created_at, updated_at)
    VALUES (?, 'ref-fr2', 2, 3, 900, 'ik-fr2', 'offered', 500, 1, ?, ?, ?)`).run(fr2, link2, ts, ts);
  h.db.prepare(`INSERT INTO organizer_funding_provider_links (request_id, organizer_id, merchant_id, link_id)
    VALUES (?, 2, '11111111-1111-4111-8111-111111111111', ?)`).run(fr2, link2);
  h.organizerChips.move({ organizerId: 2, from: 'wallet:2', to: `ticket:funding:${fr2}`, amount: 900, kind: 'funding_offer', reference: `funding:${fr2}:offer` });
  const fundRes = await h.call('POST', `/api/admin/marketplace/chips/funding/${fr2}/cancel`, {
    reason: 'Player abandoned offered payment link',
  });
  assert.equal(fundRes.status, 200);
  assert.equal(fundRes.data.funding.state, 'rejected');

  // 4. Stuck committed spin round abort
  h.db.exec("INSERT INTO tables (id, name, game, owner_id, private, chip_economy) VALUES ('spin-1', 'Club Spin', 'spingold', 2, 1, 1)");
  h.db.prepare(`INSERT INTO organizer_chip_spin_rounds (id, organizer_id, table_id, stake, max_reserve, state, entry_total, created_at, committed_at)
    VALUES ('spin-rnd-1', 2, 'spin-1', 100, 600, 'committed', 300, ?, ?)`).run(ts, ts);
  h.organizerChips.move({ organizerId: 2, from: 'wallet:2', to: 'event:spin:spin-rnd-1', amount: 300, kind: 'spin_reserve', reference: 'spin-seed-1' });
  const spinRes = await h.call('POST', '/api/admin/marketplace/chips/spin/spin-rnd-1/abort', {
    reason: 'Aborting wedged Spin round before hand deal',
  });
  assert.equal(spinRes.status, 200);
  assert.equal(spinRes.data.round.state, 'aborted');
});
