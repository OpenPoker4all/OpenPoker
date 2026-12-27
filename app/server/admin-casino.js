// SPDX-License-Identifier: AGPL-3.0-only
// Super Admin Casino Games & Gamingo Partner Control Center.
// Enforces global/per-game switches, bet limits, slot/plugin disables, stuck round rescue, and Gamingo visibility.

export const CASINO_GAME_KEYS = Object.freeze([
  'roulette',
  'blackjack',
  'crash',
  'baccarat',
  'dragontiger',
  'sicbo',
  'slots',
  'propbet',
]);

export const CASINO_CONFIG_SETTING = 'casino_config';

export const DEFAULT_CASINO_CONFIG = Object.freeze({
  enabled: true,
  maintenanceMessage: '',
  games: Object.freeze({
    roulette: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    blackjack: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    crash: { enabled: true, minBet: 100, maxBet: 500_000 },
    baccarat: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    dragontiger: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    sicbo: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    slots: { enabled: true, minBet: 10, maxBet: 1_000_000 },
    propbet: { enabled: true, minBet: 10, maxBet: 1_000_000 },
  }),
  disabledSlots: [],
  disabledSlotPlugins: [],
});

function fail(message, status = 400, code = 'admin_casino_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function read(getSetting, key, fallback) {
  return typeof getSetting === 'function' ? getSetting(key, fallback) : fallback;
}

function safeAll(db, sql, ...params) {
  try { return db.prepare(sql).all(...params); } catch { return []; }
}

function safeGet(db, sql, ...params) {
  try { return db.prepare(sql).get(...params); } catch { return null; }
}

function reqReason(value, min = 3, max = 500) {
  if (typeof value !== 'string') fail('Reason is required.');
  const clean = value.trim();
  if (clean.length < min || clean.length > max || /[\u0000-\u001f]/.test(clean)) {
    fail(`Reason must be ${min} to ${max} characters.`);
  }
  return clean;
}

/** Merge persisted casino_config with safe defaults. */
export function readCasinoConfig(getSetting) {
  const stored = read(getSetting, CASINO_CONFIG_SETTING, null);
  const games = {};
  for (const key of CASINO_GAME_KEYS) {
    const def = DEFAULT_CASINO_CONFIG.games[key];
    const g = stored?.games?.[key];
    const minBet = Number.isSafeInteger(g?.minBet) && g.minBet >= 1 ? g.minBet : def.minBet;
    const maxBet = Number.isSafeInteger(g?.maxBet) && g.maxBet >= minBet && g.maxBet <= 100_000_000 ? g.maxBet : Math.max(minBet, def.maxBet);
    games[key] = {
      enabled: typeof g?.enabled === 'boolean' ? g.enabled : def.enabled,
      minBet,
      maxBet,
    };
  }
  return {
    enabled: typeof stored?.enabled === 'boolean' ? stored.enabled : DEFAULT_CASINO_CONFIG.enabled,
    maintenanceMessage: typeof stored?.maintenanceMessage === 'string' ? stored.maintenanceMessage.slice(0, 240) : '',
    games,
    disabledSlots: Array.isArray(stored?.disabledSlots) ? stored.disabledSlots.map(String).filter(Boolean) : [],
    disabledSlotPlugins: Array.isArray(stored?.disabledSlotPlugins) ? stored.disabledSlotPlugins.map(String).filter(Boolean) : [],
  };
}

/** Server-side gate evaluated before starting any house casino round or slot spin. */
export function checkCasinoGameAllowed(getSetting, gameKey, bet = null, { slotId = null, pluginSlug = null } = {}) {
  const cfg = readCasinoConfig(getSetting);
  if (!cfg.enabled) {
    return {
      ok: false,
      status: 503,
      error: cfg.maintenanceMessage || 'Casino games are temporarily paused by the administrator.',
      config: cfg,
    };
  }
  const gameCfg = cfg.games[gameKey];
  if (gameCfg && !gameCfg.enabled) {
    return {
      ok: false,
      status: 503,
      error: `${gameKey} is temporarily disabled by the administrator.`,
      config: cfg,
    };
  }
  if (slotId && cfg.disabledSlots.includes(slotId)) {
    return {
      ok: false,
      status: 503,
      error: `Slot game "${slotId}" is temporarily disabled.`,
      config: cfg,
    };
  }
  if (pluginSlug && cfg.disabledSlotPlugins.includes(pluginSlug)) {
    return {
      ok: false,
      status: 503,
      error: `Slot plugin "${pluginSlug}" is temporarily disabled.`,
      config: cfg,
    };
  }
  if (bet !== null && gameCfg) {
    const n = Number(bet);
    if (!Number.isFinite(n) || n < gameCfg.minBet || n > gameCfg.maxBet) {
      return {
        ok: false,
        status: 400,
        error: `Bet for ${gameKey} must be between ${gameCfg.minBet.toLocaleString('en-US')} and ${gameCfg.maxBet.toLocaleString('en-US')} Play Money cents.`,
        config: cfg,
      };
    }
  }
  return { ok: true, config: cfg };
}

const KIND_GROUPS = {
  roulette: ['roulette'],
  blackjack: ['blackjack', 'blackjack_refund'],
  crash: ['crash_bet', 'crash_win', 'crash_loss', 'crash_refund'],
  baccarat: ['baccarat'],
  dragontiger: ['dragontiger'],
  sicbo: ['sicbo'],
  slots: ['slots', 'slot'],
  propbet: ['propbet'],
};

export function createAdminCasinoRoutes({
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
  gamingo,
  funProvider,
  catalogOwner,
  platformDemoOwner,
  funJurisdiction,
  json,
  requireAdmin,
  readBody,
  env = process.env,
  now = Date.now,
}) {
  function gameStats() {
    const rows = safeAll(db, `
      SELECT kind,
             COUNT(*) AS entries,
             COUNT(DISTINCT user_id) AS players,
             COALESCE(SUM(CASE WHEN amount < 0 THEN -amount ELSE 0 END), 0) AS debited,
             COALESCE(SUM(CASE WHEN amount > 0 THEN amount ELSE 0 END), 0) AS credited,
             COALESCE(SUM(-amount), 0) AS house_net,
             SUM(CASE WHEN created_at >= datetime('now', '-1 day') THEN 1 ELSE 0 END) AS entries_24h,
             COALESCE(SUM(CASE WHEN created_at >= datetime('now', '-1 day') THEN -amount ELSE 0 END), 0) AS house_net_24h
      FROM transactions
      WHERE kind IN ('roulette','blackjack','blackjack_refund','crash_bet','crash_win','crash_loss','crash_refund','baccarat','dragontiger','sicbo','slots','slot','propbet')
      GROUP BY kind
    `);
    const byKind = new Map(rows.map((r) => [r.kind, r]));
    const out = {};
    for (const [game, kinds] of Object.entries(KIND_GROUPS)) {
      let entries = 0;
      let debited = 0;
      let credited = 0;
      let houseNet = 0;
      let entries24h = 0;
      let houseNet24h = 0;
      let players = 0;
      for (const k of kinds) {
        const r = byKind.get(k);
        if (!r) continue;
        entries += Number(r.entries || 0);
        debited += Number(r.debited || 0);
        credited += Number(r.credited || 0);
        houseNet += Number(r.house_net || 0);
        entries24h += Number(r.entries_24h || 0);
        houseNet24h += Number(r.house_net_24h || 0);
        players = Math.max(players, Number(r.players || 0));
      }
      out[game] = { entries, players, debited, credited, houseNet, entries24h, houseNet24h };
    }
    return out;
  }

  return async function handleAdminCasino(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/api/admin/casino')) return false;
    const actor = requireAdmin(req, res);
    if (!actor) return true;

    try {
      if (p === '/api/admin/casino/overview' && req.method === 'GET') {
        const config = readCasinoConfig(getSetting);
        const stats = gameStats();

        const userLookup = (uid) => safeGet(db, 'SELECT login, nick FROM users WHERE id = ?', uid);
        const activeBlackjack = [];
        if (bjHands) {
          for (const [uid, h] of bjHands.entries()) {
            const u = userLookup(uid);
            activeBlackjack.push({
              userId: uid,
              login: u?.login || null,
              nick: u?.nick || `User #${uid}`,
              bet: h.bet,
              sessionId: h.sessionId,
              playerCards: Array.isArray(h.player) ? h.player.length : 0,
              dealerUpCard: h.dealer?.[0] ? `${h.dealer[0].r || ''}${h.dealer[0].s || ''}` : null,
            });
          }
        }

        const activeCrash = [];
        if (crashRounds) {
          for (const [rid, r] of crashRounds.entries()) {
            const u = userLookup(r.userId);
            activeCrash.push({
              roundId: rid,
              userId: r.userId,
              login: u?.login || null,
              nick: u?.nick || `User #${r.userId}`,
              bet: r.bet,
              status: r.status,
              refundable: r.status === 'live',
              startedAt: r.startedAt,
              ageSec: Math.max(0, Math.round((now() - r.startedAt) / 1000)),
            });
          }
        }

        const disabledSlots = new Set(config.disabledSlots);
        const builtInSlots = (typeof slotCatalog === 'function' ? slotCatalog() : []).map((g) => ({
          ...g,
          enabled: !disabledSlots.has(g.id),
        }));

        const disabledPlugins = new Set(config.disabledSlotPlugins);
        const slotPlugins = (typeof listSlotPlugins === 'function' ? listSlotPlugins() : []).map((pl) => ({
          ...pl,
          enabled: !disabledPlugins.has(pl.id),
        }));

        const recentBigWins = safeAll(db, `
          SELECT t.id, t.user_id, u.nick, u.login, t.kind, t.amount, t.memo, t.created_at
          FROM transactions t
          LEFT JOIN users u ON u.id = t.user_id
          WHERE t.amount > 0 AND t.kind IN ('slots','slot','roulette','crash_win','blackjack','baccarat','dragontiger','sicbo','propbet')
          ORDER BY t.id DESC
          LIMIT 25
        `);

        const ownerNum = Number(catalogOwner);
        const validOwner = Number.isSafeInteger(ownerNum) && ownerNum > 0;
        const platformDemoEnabled = validOwner
          ? read(getSetting, `gamingo_platform_demo_${ownerNum}`, platformDemoOwner === String(catalogOwner)) === true
          : false;
        const organizerFunInstalled = validOwner
          ? read(getSetting, `gamingo_fun_installed_${ownerNum}`, false) === true
          : false;

        const organizerRows = [];
        if (gamingo?.readiness) {
          const orgIds = new Set();
          for (const r of safeAll(db, "SELECT user_id AS id FROM organizer_billing_memberships WHERE role = 'organizer'")) orgIds.add(Number(r.id));
          if (validOwner) orgIds.add(ownerNum);
          for (const oid of orgIds) {
            try {
              const u = safeGet(db, 'SELECT nick, login FROM users WHERE id = ?', oid);
              const readiness = gamingo.readiness(oid);
              organizerRows.push({ ownerId: oid, nick: u?.nick || `Organizer #${oid}`, login: u?.login || '', ...readiness });
            } catch { /* ignore */ }
          }
        }

        json(res, 200, {
          config,
          stats,
          activeBlackjack,
          activeCrash,
          builtInSlots,
          slotPlugins,
          recentBigWins,
          gamingo: {
            configured: Boolean(env.GAMINGO_OPERATOR_ID && env.GAMINGO_KEY_ID && env.GAMINGO_KEY_SECRET),
            operatorId: env.GAMINGO_OPERATOR_ID || null,
            aggregatorId: env.GAMINGO_AGGREGATOR_ID || null,
            funJurisdiction: funJurisdiction || null,
            catalogOwner: validOwner ? ownerNum : null,
            platformDemoEnabled,
            organizerFunInstalled,
            organizers: organizerRows,
          },
        });
        return true;
      }

      if (p === '/api/admin/casino/config' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Casino config must be an object.');
        const current = readCasinoConfig(getSetting);

        const next = {
          enabled: typeof body.enabled === 'boolean' ? body.enabled : current.enabled,
          maintenanceMessage: body.maintenanceMessage !== undefined
            ? String(body.maintenanceMessage || '').trim().slice(0, 240)
            : current.maintenanceMessage,
          games: { ...current.games },
          disabledSlots: Array.isArray(body.disabledSlots)
            ? [...new Set(body.disabledSlots.map((s) => String(s).trim()).filter(Boolean))].slice(0, 100)
            : current.disabledSlots,
          disabledSlotPlugins: Array.isArray(body.disabledSlotPlugins)
            ? [...new Set(body.disabledSlotPlugins.map((s) => String(s).trim()).filter(Boolean))].slice(0, 100)
            : current.disabledSlotPlugins,
        };

        if (body.games && typeof body.games === 'object') {
          for (const key of CASINO_GAME_KEYS) {
            if (!body.games[key]) continue;
            const g = body.games[key];
            const minBet = g.minBet !== undefined ? Number(g.minBet) : current.games[key].minBet;
            const maxBet = g.maxBet !== undefined ? Number(g.maxBet) : current.games[key].maxBet;
            if (!Number.isSafeInteger(minBet) || minBet < 1 || minBet > 100_000_000) {
              fail(`Invalid minBet for ${key}.`);
            }
            if (!Number.isSafeInteger(maxBet) || maxBet < minBet || maxBet > 100_000_000) {
              fail(`Invalid maxBet for ${key} (must be >= minBet and <= 100,000,000).`);
            }
            next.games[key] = {
              enabled: typeof g.enabled === 'boolean' ? g.enabled : current.games[key].enabled,
              minBet,
              maxBet,
            };
          }
        }

        setSetting(CASINO_CONFIG_SETTING, next);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_casino_config', JSON.stringify(next));
        json(res, 200, { ok: true, config: readCasinoConfig(getSetting) });
        return true;
      }

      const bjMatch = p.match(/^\/api\/admin\/casino\/blackjack\/(\d+)\/clear$/);
      if (bjMatch && req.method === 'POST') {
        const targetId = Number(bjMatch[1]);
        const body = await readBody(req);
        const reason = reqReason(body?.reason);
        const refund = Boolean(body?.refund);
        if (!bjHands?.has(targetId)) fail('No active blackjack hand for this user.', 404);
        const hand = bjHands.get(targetId);
        let balance = null;
        if (refund && hand.bet > 0 && addTransaction) {
          balance = addTransaction(targetId, 'blackjack_refund', hand.bet, `Admin blackjack refund: ${reason}`, 'USD', {
            sessionId: hand.sessionId,
            reference: `bj:end:${hand.sessionId}`, // the hand's one ending, so a restart does not refund it again,
          });
        }
        bjHands.delete(targetId);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_casino_blackjack_clear', JSON.stringify({ targetId, sessionId: hand.sessionId, bet: hand.bet, refund, reason }));
        json(res, 200, { ok: true, userId: targetId, refunded: refund, amount: refund ? hand.bet : 0, balance });
        return true;
      }

      const crashMatch = p.match(/^\/api\/admin\/casino\/crash\/([^/]+)\/clear$/);
      if (crashMatch && req.method === 'POST') {
        const roundId = decodeURIComponent(crashMatch[1]);
        const body = await readBody(req);
        const reason = reqReason(body?.reason);
        const refund = Boolean(body?.refund);
        if (!crashRounds?.has(roundId)) fail('Active crash round not found.', 404);
        const round = crashRounds.get(roundId);
        if (refund) {
          if (round.status !== 'live') {
            fail('Only unsettled live crash rounds can be refunded. Use Clear only for already settled rounds.', 409, 'crash_round_settled');
          }
          const settled = safeGet(
            db,
            "SELECT 1 FROM transactions WHERE session_id = ? AND kind IN ('crash_win','crash_loss','crash_refund') LIMIT 1",
            round.id,
          );
          if (settled) {
            fail('This crash round already has a settlement or refund recorded.', 409, 'crash_round_settled');
          }
        }
        let balance = null;
        if (refund && round.bet > 0 && addTransaction) {
          balance = addTransaction(round.userId, 'crash_refund', round.bet, `Admin crash refund: ${reason}`, 'USD', {
            sessionId: round.id,
            reference: `crash:end:${round.id}`,
          });
        }
        crashRounds.delete(roundId);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_casino_crash_clear', JSON.stringify({ roundId, userId: round.userId, bet: round.bet, refund, reason }));
        json(res, 200, { ok: true, roundId, userId: round.userId, refunded: refund, amount: refund ? round.bet : 0, balance });
        return true;
      }

      const rtpMatch = p.match(/^\/api\/admin\/casino\/slot-plugins\/([a-z0-9-]+)\/verify-rtp$/);
      if (rtpMatch && req.method === 'POST') {
        const slug = rtpMatch[1];
        const manifest = typeof getSlotPlugin === 'function' ? getSlotPlugin(slug) : null;
        if (!manifest) fail('Slot plugin not found.', 404);
        if (typeof verifySlotPluginRtp !== 'function') fail('RTP verifier unavailable.', 503);
        const report = verifySlotPluginRtp(manifest, { spins: 50_000 });
        json(res, 200, { ok: true, slug, report });
        return true;
      }

      if (p === '/api/admin/casino/gamingo' && req.method === 'POST') {
        const body = await readBody(req);
        const ownerNum = Number(catalogOwner);
        const validOwner = Number.isSafeInteger(ownerNum) && ownerNum > 0;
        if (body?.platformDemoEnabled !== undefined) {
          if (!validOwner) fail('GAMINGO_CATALOG_ORGANIZER_ID is not configured on this server.', 409);
          setSetting(`gamingo_platform_demo_${ownerNum}`, Boolean(body.platformDemoEnabled));
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_casino_gamingo_demo', JSON.stringify({ ownerNum, enabled: Boolean(body.platformDemoEnabled) }));
        }
        if (body?.organizerFunInstalled !== undefined) {
          if (!validOwner) fail('GAMINGO_CATALOG_ORGANIZER_ID is not configured on this server.', 409);
          setSetting(`gamingo_fun_installed_${ownerNum}`, Boolean(body.organizerFunInstalled));
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_casino_gamingo_fun', JSON.stringify({ ownerNum, installed: Boolean(body.organizerFunInstalled) }));
        }
        let catalogProbe = null;
        if (body?.probeCatalog) {
          if (!funProvider || !funJurisdiction) {
            catalogProbe = { ok: false, error: 'Gamingo fun provider or jurisdiction is not configured.' };
          } else {
            try {
              const resCatalog = await funProvider().games(funJurisdiction);
              const games = Array.isArray(resCatalog?.games) ? resCatalog.games : [];
              const enabled = games.filter((g) => g.enabled === true && g.maintenance === false).length;
              catalogProbe = {
                ok: true,
                total: games.length,
                enabled,
                maintenance: games.filter((g) => g.maintenance === true).length,
                sample: games.slice(0, 8).map((g) => ({ id: g.game_id, title: g.title, enabled: Boolean(g.enabled), maintenance: Boolean(g.maintenance) })),
              };
            } catch (err) {
              catalogProbe = { ok: false, error: err?.message || 'Catalog probe failed.' };
            }
          }
        }
        json(res, 200, { ok: true, catalogProbe });
        return true;
      }

      return false;
    } catch (error) {
      if (!error.status) throw error;
      json(res, error.status, { error: error.message, ...(error.code ? { code: error.code } : {}) });
      return true;
    }
  };
}
