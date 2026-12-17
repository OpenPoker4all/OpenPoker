// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  checkCasinoGameAllowed,
  createAdminCasinoRoutes,
  DEFAULT_CASINO_CONFIG,
  readCasinoConfig,
} from './admin-casino.js';
import { slotCatalog } from './slots.js';
import { getSlotPlugin, listSlotPlugins, verifySlotPluginRtp } from './slot-plugin-sdk.js';
import { startServer } from './test-helpers.js';

const FAKE_GAMINGO_SECRET = 'GAMINGO_SECRET_DO_NOT_LEAK_XYZ';

function makeHarness(t) {
  let nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, login TEXT UNIQUE NOT NULL, nick TEXT NOT NULL,
      balance INTEGER DEFAULT 100000, is_admin INTEGER DEFAULT 0
    );
    CREATE TABLE audit_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT, actor TEXT, action TEXT, detail TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
      kind TEXT NOT NULL, amount INTEGER NOT NULL, memo TEXT,
      session_id TEXT, reference TEXT,
      created_at TEXT DEFAULT (datetime('now'))
    );
    CREATE TABLE organizer_billing_memberships (
      user_id INTEGER NOT NULL, role TEXT NOT NULL, active INTEGER NOT NULL, expires_at TEXT NOT NULL
    );
    INSERT INTO users (id, login, nick, balance, is_admin) VALUES
      (1, 'admin', 'Owner', 100000, 1),
      (2, 'player1', 'Player One', 50000, 0),
      (3, 'org1', 'Organizer One', 50000, 0);
    INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at)
      VALUES (3, 'organizer', 1, '2027-01-01T00:00:00.000Z');
    INSERT INTO transactions (user_id, kind, amount, memo, session_id, reference) VALUES
      (2, 'roulette', -100, 'Bet', NULL, NULL),
      (2, 'roulette', 50, 'Partial win', NULL, NULL),
      (2, 'crash_win', 2000, 'Cashout', 'crash-already-paid-1', 'crash:end:crash-already-paid-1');
  `);

  const settings = new Map();
  const getSetting = (k, fallback) => (settings.has(k) ? settings.get(k) : fallback);
  const setSetting = (k, v) => settings.set(k, v);

  const bjHands = new Map([[2, { bet: 500, sessionId: 'bj-sess-1', player: [{ r: 'A', s: 's' }, { r: '9', s: 'h' }], dealer: [{ r: 'K', s: 'd' }] }]]);
  const crashRounds = new Map([
    ['crash-rnd-1', { id: 'crash-rnd-1', userId: 2, bet: 1000, status: 'live', startedAt: nowMs - 45_000 }],
    ['crash-cashed-1', { id: 'crash-cashed-1', userId: 2, bet: 1000, status: 'cashed', startedAt: nowMs - 20_000 }],
    ['crash-already-paid-1', { id: 'crash-already-paid-1', userId: 2, bet: 1000, status: 'live', startedAt: nowMs - 15_000 }],
  ]);
  const creditedTx = [];
  const addTransaction = (userId, kind, amount, memo, currency, opts) => {
    creditedTx.push({ userId, kind, amount, memo, currency, opts });
    db.prepare('UPDATE users SET balance = balance + ? WHERE id = ?').run(amount, userId);
    db.prepare('INSERT INTO transactions (user_id, kind, amount, memo, session_id, reference) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, kind, amount, memo, opts?.sessionId || null, opts?.reference || null);
    return db.prepare('SELECT balance FROM users WHERE id = ?').get(userId).balance;
  };

  let lastRes = null;
  const json = (res, status, data) => { lastRes = { status, data }; res.status = status; res.data = data; };
  const adminActor = { id: 1, login: 'admin', nick: 'Owner', is_admin: 1 };

  const handler = createAdminCasinoRoutes({
    db,
    getSetting,
    setSetting,
    bjHands,
    crashRounds,
    addTransaction,
    slotCatalog,
    listSlotPlugins,
    getSlotPlugin,
    verifySlotPluginRtp,
    gamingo: {
      readiness: (oid) => ({
        organizer_membership_active: oid === 3,
        gamingo_connection_configured: false,
        ready: false,
        blockers: ['Connect Gamingo account'],
      }),
    },
    funProvider: () => ({
      games: async () => ({
        games: [
          { game_id: 'g1', title: 'Royal Slots', enabled: true, maintenance: false },
          { game_id: 'g2', title: 'Maint Game', enabled: false, maintenance: true },
        ],
      }),
    }),
    catalogOwner: '3',
    platformDemoOwner: '3',
    funJurisdiction: 'RO',
    json,
    requireAdmin: () => adminActor,
    readBody: async (req) => req.body || {},
    env: { GAMINGO_OPERATOR_ID: 'op-1', GAMINGO_KEY_ID: 'kid-1', GAMINGO_KEY_SECRET: FAKE_GAMINGO_SECRET },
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

  return { db, call, getSetting, setSetting, bjHands, crashRounds, creditedTx };
}

test('readCasinoConfig and checkCasinoGameAllowed enforce global switch, per-game switches, bet limits, and slots/plugins', () => {
  const settings = new Map();
  const getSetting = (k, f) => (settings.has(k) ? settings.get(k) : f);

  const def = readCasinoConfig(getSetting);
  assert.equal(def.enabled, true);
  assert.equal(def.games.roulette.minBet, DEFAULT_CASINO_CONFIG.games.roulette.minBet);
  assert.equal(def.games.crash.maxBet, DEFAULT_CASINO_CONFIG.games.crash.maxBet);

  assert.equal(checkCasinoGameAllowed(getSetting, 'roulette', 10).ok, true);
  assert.equal(checkCasinoGameAllowed(getSetting, 'crash', 50).status, 400); // below 100
  assert.equal(checkCasinoGameAllowed(getSetting, 'roulette', 2_000_000).status, 400); // above 1_000_000

  settings.set('casino_config', {
    enabled: false,
    maintenanceMessage: 'Scheduled table audit',
  });
  const paused = checkCasinoGameAllowed(getSetting, 'blackjack', 100);
  assert.equal(paused.ok, false);
  assert.equal(paused.status, 503);
  assert.equal(paused.error, 'Scheduled table audit');

  settings.set('casino_config', {
    enabled: true,
    games: { baccarat: { enabled: false, minBet: 10, maxBet: 1000 } },
    disabledSlots: ['olympus-gold'],
    disabledSlotPlugins: ['emerald-orbit-slots'],
  });
  assert.equal(checkCasinoGameAllowed(getSetting, 'baccarat', 50).status, 503);
  assert.equal(checkCasinoGameAllowed(getSetting, 'slots', 25, { slotId: 'olympus-gold' }).status, 503);
  assert.equal(checkCasinoGameAllowed(getSetting, 'slots', 25, { pluginSlug: 'emerald-orbit-slots' }).status, 503);
  assert.equal(checkCasinoGameAllowed(getSetting, 'slots', 25, { slotId: 'dragon-crown' }).ok, true);
});

test('admin casino overview maps slotPlugins by id without leaking secrets and saves validated config', async (t) => {
  const h = makeHarness(t);

  const ov = await h.call('GET', '/api/admin/casino/overview');
  assert.equal(ov.status, 200);
  assert.ok(!JSON.stringify(ov.data).includes(FAKE_GAMINGO_SECRET), 'Must never leak GAMINGO_KEY_SECRET');
  assert.equal(ov.data.stats.roulette.houseNet, 50);
  assert.equal(ov.data.activeBlackjack.length, 1);
  assert.equal(ov.data.activeCrash.length, 3);
  assert.equal(ov.data.activeCrash.find((r) => r.roundId === 'crash-rnd-1').refundable, true);
  assert.equal(ov.data.activeCrash.find((r) => r.roundId === 'crash-cashed-1').refundable, false);
  const emerald = ov.data.slotPlugins.find((pl) => pl.id === 'emerald-orbit-slots');
  assert.ok(emerald);
  assert.equal(emerald.enabled, true);

  // Reject invalid min > max
  const bad = await h.call('POST', '/api/admin/casino/config', {
    games: { roulette: { enabled: true, minBet: 5000, maxBet: 100 } },
  });
  assert.equal(bad.status, 400);

  // Disable emerald-orbit-slots and verify overview reflects enabled=false using pl.id
  const saved = await h.call('POST', '/api/admin/casino/config', {
    enabled: true,
    disabledSlotPlugins: ['emerald-orbit-slots'],
    games: { roulette: { enabled: true, minBet: 50, maxBet: 50000 } },
  });
  assert.equal(saved.status, 200);
  const ov2 = await h.call('GET', '/api/admin/casino/overview');
  const emeraldAfter = ov2.data.slotPlugins.find((pl) => pl.id === 'emerald-orbit-slots');
  assert.equal(emeraldAfter.enabled, false);
});

test('emergency round clear + refund, 50k RTP verification, and Gamingo controls work accurately', async (t) => {
  const h = makeHarness(t);

  // Clear + refund Blackjack
  const bj = await h.call('POST', '/api/admin/casino/blackjack/2/clear', { refund: true, reason: 'Stuck player session' });
  assert.equal(bj.status, 200);
  assert.equal(bj.data.refunded, true);
  assert.equal(bj.data.amount, 500);
  assert.equal(h.bjHands.has(2), false);

  // Clear + refund unsettled Crash round succeeds
  const cr = await h.call('POST', '/api/admin/casino/crash/crash-rnd-1/clear', { refund: true, reason: 'Stuck round recovery' });
  assert.equal(cr.status, 200);
  assert.equal(cr.data.amount, 1000);
  assert.equal(h.crashRounds.has('crash-rnd-1'), false);
  assert.equal(h.db.prepare('SELECT balance FROM users WHERE id = 2').get().balance, 51500);

  // Already-cashed Crash round refuses stake refund (409), allows clear without refund
  const crCashedRefund = await h.call('POST', '/api/admin/casino/crash/crash-cashed-1/clear', { refund: true, reason: 'Double credit attempt' });
  assert.equal(crCashedRefund.status, 409);
  assert.equal(crCashedRefund.data.code, 'crash_round_settled');
  assert.equal(h.crashRounds.has('crash-cashed-1'), true);
  assert.equal(h.db.prepare('SELECT balance FROM users WHERE id = 2').get().balance, 51500);

  const crDbPaidRefund = await h.call('POST', '/api/admin/casino/crash/crash-already-paid-1/clear', { refund: true, reason: 'Already settled in DB' });
  assert.equal(crDbPaidRefund.status, 409);
  assert.equal(crDbPaidRefund.data.code, 'crash_round_settled');

  const crCashedClearOnly = await h.call('POST', '/api/admin/casino/crash/crash-cashed-1/clear', { refund: false, reason: 'Remove settled display entry' });
  assert.equal(crCashedClearOnly.status, 200);
  assert.equal(crCashedClearOnly.data.refunded, false);
  assert.equal(crCashedClearOnly.data.amount, 0);
  assert.equal(h.crashRounds.has('crash-cashed-1'), false);
  assert.equal(h.db.prepare('SELECT balance FROM users WHERE id = 2').get().balance, 51500);

  // Verify Emerald Orbit 50k-spin RTP
  const rtp = await h.call('POST', '/api/admin/casino/slot-plugins/emerald-orbit-slots/verify-rtp');
  assert.equal(rtp.status, 200);
  assert.equal(rtp.data.slug, 'emerald-orbit-slots');
  assert.equal(rtp.data.report.pluginId, 'emerald-orbit-slots');
  assert.equal(rtp.data.report.spins, 50_000);
  assert.equal(typeof rtp.data.report.rtpPercent, 'number');
  assert.equal(typeof rtp.data.report.withinBounds, 'boolean');

  // Gamingo toggle + live probe
  const gam = await h.call('POST', '/api/admin/casino/gamingo', {
    platformDemoEnabled: false,
    organizerFunInstalled: true,
    probeCatalog: true,
  });
  assert.equal(gam.status, 200);
  assert.equal(h.getSetting('gamingo_platform_demo_3'), false);
  assert.equal(h.getSetting('gamingo_fun_installed_3'), true);
  assert.equal(gam.data.catalogProbe.ok, true);
  assert.equal(gam.data.catalogProbe.total, 2);
  assert.equal(gam.data.catalogProbe.enabled, 1);
  assert.equal(gam.data.catalogProbe.maintenance, 1);
});

test('runtime casino endpoints honor Super Admin disable & bet limits over HTTP', async () => {
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const reg = await srv.post('/api/auth/register', { body: { login: 'casino_player', nick: 'CasinoPlayer', password: 'casino-password-1' } });
    assert.equal(reg.status, 200);
    const playerToken = reg.data.token;

    // Disable emerald-orbit-slots and raise roulette minBet to 500
    const cfg = await srv.post('/api/admin/casino/config', {
      token: admin,
      body: {
        enabled: true,
        disabledSlotPlugins: ['emerald-orbit-slots'],
        games: { roulette: { enabled: true, minBet: 500, maxBet: 10000 } },
      },
    });
    assert.equal(cfg.status, 200);

    const lowBet = await srv.post('/api/games/roulette', { token: playerToken, body: { bet: 100, kind: 'red' } });
    assert.equal(lowBet.status, 400);

    const disabledPlugin = await srv.post('/api/plugins/slots/emerald-orbit-slots/spin', { token: playerToken, body: { bet: 100 } });
    assert.equal(disabledPlugin.status, 503);
  } finally {
    await srv.stop();
  }
});
