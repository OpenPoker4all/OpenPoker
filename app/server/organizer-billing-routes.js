// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto';
import { isPaymentUuid } from './club-entry-provider.js';
import { organizerSpinOutcome } from './organizer-spin-prizes.js';
import { ECOSYSTEM_TARIFFS, ORGANIZER_TARIFFS } from './organizer-billing.js';
import { cashRakeConfig, validateCashRake } from './cash-rake.js';
import { FUNDING_AMOUNTS, fundingLinkKey, readNervixPayRuntimeConfig } from './admin-nervixpay.js';
import { guestLogin } from './guest-login.js';

function manualFundingConfig(mode, env, getSetting) {
  const disabled = { enabled: false, links: [] };
  const cfg = readNervixPayRuntimeConfig(getSetting, env);
  if (mode !== 'enforce' || !cfg.nervixpay_manual_funding_enabled) return disabled;
  // An amount without its own link is not offered, so a new one can be added when its link exists.
  const links = FUNDING_AMOUNTS.map((amount_cents) => ({ amount_cents, id: cfg[fundingLinkKey(amount_cents)] })).filter(({ id }) => id);
  const merchant = cfg.nervixpay_funding_merchant?.trim();
  const account = cfg.nervixpay_funding_account?.trim();
  if (!merchant || !account || !links.length || links.some(({ id }) => !isPaymentUuid(id)) || new Set(links.map(({ id }) => id.toLowerCase())).size !== links.length) return disabled;
  return { enabled: true, merchant_display: merchant, settlement_account_display: account,
    assets: ['USDC on Polygon', 'USDT on BNB Chain'],
    links: links.map(({ amount_cents, id }) => ({ amount_cents, url: 'https://nervixpay.live/l/' + id })) };
}

function fail(message, status = 400, code) { throw Object.assign(new Error(message), { status }, code ? { code } : null); }
function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((key) => !allowed.includes(key))) fail('Unexpected request field.');
  return body;
}

export function createOrganizerBillingRoutes({ db, billing, tenantSubdomains, json, requireUser, requireAdmin, readBody, liveTables, getSetting, broadcastState, eventResults }) {
  db.exec(`CREATE TABLE IF NOT EXISTS organizer_spin_schedule (
    table_id TEXT PRIMARY KEY REFERENCES tables(id), start_at TEXT NOT NULL, started_at TEXT
  )`);
  const resources = (userId) => ({
    tables: db.prepare('SELECT id,name,game,sb,bb,private,owner_id,chip_economy,rake_percent,rake_cap,min_buyin,max_buyin,seats FROM tables WHERE private=1 AND play_money=0 AND owner_id=?').all(userId).map((row) => ({
      ...row, session: row.game === 'spingold' ? null : billing.cashSession(userId, row.id),
      ...cashRakeConfig(row, getSetting),
      ...(row.game === 'spingold' && row.chip_economy ? { rakePercent: row.rake_percent ?? 5 } : {}),
      spinRound: row.game === 'spingold' ? db.prepare('SELECT id,state,max_reserve,outcome FROM organizer_chip_spin_rounds WHERE table_id=? ORDER BY created_at DESC,rowid DESC LIMIT 1').get(row.id) || null : null,
      occupied: liveTables.get(row.id)?.table?.occupiedSeats().length || 0,
      schedule: db.prepare('SELECT start_at,started_at FROM organizer_spin_schedule WHERE table_id=?').get(row.id) || null,
    })),
    tournaments: db.prepare('SELECT id,name,start_at,status,format,mode,buyin,fee,starting_stack,blind_speed,late_reg,max_players,entrants,bounty,chip_economy FROM tournaments WHERE private=1 AND play_money=0 AND owner_id=? AND NOT (enabled=0 AND status=\'cancelled\')').all(userId)
      .map((row) => (row.status === 'completed' && row.chip_economy ? { ...row, podium: eventResults.podium({ ...row, owner_id: userId }) } : row)),
    entrant_fees: billing.entrantFeeOutlook(userId),
  });
  return async (req, res, url) => {
    const p = url.pathname;
    if (!p.startsWith('/api/marketplace/billing') && !p.startsWith('/api/admin/marketplace/billing/')) return false;
    if (p === '/api/marketplace/billing' && req.method === 'GET') {
      const manualFunding = manualFundingConfig(billing.mode, process.env, getSetting);
      json(res, 200, {
        mode: billing.mode, chip_mode: process.env.GGPOKER_ORGANIZER_CHIPS === 'enforce' ? 'enforce' : 'off', tariffs: ORGANIZER_TARIFFS, ecosystem_tariffs: ECOSYSTEM_TARIFFS, checkout_enabled: false,
        manual_funding: manualFunding, organizer_free_week: billing.freeWeekOffer(),
      }); return true;
    }
    if (p === '/api/admin/marketplace/billing/credits') {
      const actor = requireAdmin(req, res); if (!actor) return true;
      if (req.method !== 'POST') fail('Method not allowed.', 405);
      const b = fields(await readBody(req), ['userId', 'amountCents', 'reference']);
      json(res, 200, billing.credit({ ...b, actor: actor.id })); return true;
    }
    if (p.startsWith('/api/admin/marketplace/billing/')) {
      const actor = requireAdmin(req, res); if (!actor) return true;
      if (p === '/api/admin/marketplace/billing/promotions') {
        res.setHeader('Cache-Control','private, no-store');
        if (req.method === 'GET') json(res,200,{promotions:billing.listPromos(actor.id)});
        else if (req.method === 'POST') json(res,200,billing.createPromo(actor.id,fields(await readBody(req),['code','amountCents','audience','limit','expiresAt'])));
        else fail('Method not allowed.',405);
        return true;
      }
      if (p === '/api/admin/marketplace/billing/promotions/stop' && req.method === 'POST') {
        json(res,200,billing.stopPromo(actor.id,fields(await readBody(req),['code']).code));
        return true;
      }
      if (p === '/api/admin/marketplace/billing/refunds') {
        if (req.method === 'GET') { json(res, 200, { refunds: billing.listCreditRefunds() }); return true; }
        if (req.method !== 'POST') fail('Method not allowed.', 405);
        const b = fields(await readBody(req), ['userId', 'originalReference', 'amountCents', 'requestId', 'reason']);
        json(res, 200, billing.reserveCreditRefund({ ...b, actor: actor.id })); return true;
      }
      const refundAction = p.match(/^\/api\/admin\/marketplace\/billing\/refunds\/([^/]+)\/(paid|cancel)$/);
      if (!refundAction) fail('Billing route not found.', 404);
      if (req.method !== 'POST') fail('Method not allowed.', 405);
      const requestId = decodeURIComponent(refundAction[1]);
      const paid = refundAction[2] === 'paid';
      const b = fields(await readBody(req), paid ? ['externalReference'] : ['reason']);
      json(res, 200, paid ? billing.markCreditRefundPaid({ ...b, requestId, actor: actor.id })
        : billing.cancelCreditRefund({ ...b, requestId, actor: actor.id })); return true;
    }
    const user = requireUser(req, res); if (!user) return true;
    if (p === '/api/marketplace/billing/welcome') {
      res.setHeader('Cache-Control','private, no-store');
      if (req.method === 'GET') json(res,200,{coupons:billing.welcome(user.id)});
      else if (req.method === 'POST') json(res,200,billing.claimWelcome(user.id,fields(await readBody(req),['role']).role));
      else fail('Method not allowed.',405);
      return true;
    }
    if (p === '/api/marketplace/billing/promotions/claim' && req.method === 'POST') {
      json(res,200,billing.claimPromo(user.id,fields(await readBody(req),['code']).code));
      return true;
    }
    if (p === '/api/marketplace/billing/wallet' && req.method === 'GET') {
      res.setHeader('Cache-Control','private, no-store');
      json(res,200,billing.wallet(user.id,url.searchParams.get('before')));
      return true;
    }
    if (p === '/api/marketplace/billing/me' && req.method === 'GET') {
      const account = billing.account(user.id);
      const slug = account.memberships.organizer.active ? tenantSubdomains?.ensureClubSlug(user.id, user.nick) : null;
      const casino = slug ? {
        ownerId: user.id,
        slug,
        url: `https://${slug}.${tenantSubdomains.baseDomain}`,
        previewPath: `/c/${slug}`,
        marketplacePath: '/marketplace',
      } : null;
      json(res, 200, { ...account, casino, ledger: billing.history(user.id), ...resources(user.id) }); return true;
    }
    if (req.method !== 'POST') fail('Method not allowed.', 405);
    if (billing.mode !== 'enforce') fail('Service-credit billing is not active on this installation.', 409);
    if (p === '/api/marketplace/billing/auto-renew') {
      const b = fields(await readBody(req), ['enabled', 'priceCents']);
      json(res, 200, billing.setAutoRenew({ ...b, userId: user.id })); return true;
    }
    if (p === '/api/marketplace/billing/free-week') {
      if (guestLogin.test(user.login)) fail('Create a free account to start your free week.', 403, 'guest_account');
      json(res, 200, billing.startFreeWeek({ userId: user.id })); return true;
    }
    if (p === '/api/marketplace/billing/subscribe') {
      const b = fields(await readBody(req), ['role', 'idempotencyKey']);
      json(res, 200, billing.subscribe({ ...b, userId: user.id })); return true;
    }
    const action = p.match(/^\/api\/marketplace\/billing\/(cash|spin|tournament)\/([^/]+)\/(start|stop|reschedule|rake|edit)$/);
    if (!action) fail('Billing route not found.', 404);
    const [, kind, encodedId, operation] = action;
    const id = decodeURIComponent(encodedId);
    const b = fields(await readBody(req), operation === 'edit'
      ? ['name', 'sb', 'bb', 'min_buyin', 'max_buyin', 'seats', 'rakePercent', 'rakeCap', 'bombPot', 'idempotencyKey', 'freeWeekOnly']
      : operation === 'rake' ? (kind === 'spin' ? ['rakePercent'] : ['rakePercent', 'rakeCap'])
        : operation === 'reschedule' ? ['startAt', 'idempotencyKey', 'freeWeekOnly']
          : operation === 'start' ? ['idempotencyKey', 'freeWeekOnly'] : []);
    if (kind === 'cash' && operation === 'edit' && b.idempotencyKey) {
      const replayedEdit = billing.replayTableEdit({ userId: user.id, oldTableId: id, idempotencyKey: b.idempotencyKey });
      if (replayedEdit) {
        const fresh = db.prepare('SELECT id,name,game,sb,bb,min_buyin,max_buyin,seats,rake_percent,rake_cap,chip_economy,bomb_pot FROM tables WHERE id=?').get(replayedEdit.id);
        json(res, 200, { ok: true, oldTableId: id, id: replayedEdit.id, table: fresh, replayed: true }); return true;
      }
    }
    const row = kind === 'tournament'
      ? db.prepare('SELECT * FROM tournaments WHERE id=? AND owner_id=? AND private=1').get(id, user.id)
      : db.prepare('SELECT * FROM tables WHERE id=? AND owner_id=? AND private=1').get(id, user.id);
    if (!row || (kind === 'spin' && row.game !== 'spingold') || (kind === 'cash' && row.game === 'spingold')) fail('Resource not found.', 404);
    if (row.play_money) fail('Play Money resources do not use service-credit billing.', 409);
    if (kind === 'cash' && operation === 'edit') {
      const live = liveTables.get(id)?.table;
      if (live?.occupiedSeats().length || live?.handInProgress() || live?.reservations?.size || live?.financialError
        || db.prepare("SELECT 1 FROM organizer_chip_sessions WHERE table_id=? AND status='open'").get(id)) {
        fail('Finish active hands and clear all seats before editing table settings (editing mints a new Table ID).', 409);
      }
      const sb = b.sb !== undefined ? Math.max(1, Math.round(Number(b.sb))) : row.sb;
      const bb = b.bb !== undefined ? Math.max(sb, Math.round(Number(b.bb))) : Math.max(sb, row.bb);
      const minBuyin = b.min_buyin !== undefined ? Math.max(bb, Math.round(Number(b.min_buyin))) : Math.max(bb, row.min_buyin);
      const maxBuyin = b.max_buyin !== undefined ? Math.max(minBuyin, Math.round(Number(b.max_buyin))) : Math.max(minBuyin, row.max_buyin);
      if (![sb, bb, minBuyin, maxBuyin].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 9_000_000_000)) {
        fail('Use bounded whole Cash Chips for stakes and buy-ins.');
      }
      const seats = b.seats !== undefined ? Math.max(2, Math.min(9, Math.round(Number(b.seats)))) : row.seats;
      const rakePercent = b.rakePercent !== undefined ? b.rakePercent : (row.rake_percent ?? 5);
      const rakeCap = b.rakeCap !== undefined ? b.rakeCap : (row.rake_cap ?? 300);
      const rake = row.chip_economy ? validateCashRake({ rakePercent, rakeCap }) : { rakePercent, rakeCap };
      const name = b.name !== undefined ? (String(b.name).trim().slice(0, 40) || row.name) : row.name;
      const bombPot = b.bombPot !== undefined ? (b.bombPot ? 1 : 0) : (row.bomb_pot ? 1 : 0);
      const newId = `home-${user.id}-${randomBytes(16).toString('base64url')}`;
      const editPayload = JSON.stringify({ name, sb, bb, minBuyin, maxBuyin, seats, rake, bombPot });
      const edited = billing.editCashTable({
        userId: user.id, oldTableId: id, idempotencyKey: b.idempotencyKey, payload: editPayload, freeWeekOnly: b.freeWeekOnly === true,
        edit: () => {
          db.prepare(`INSERT INTO tables (id,name,game,category,sb,bb,ante,min_buyin,max_buyin,seats,speed,featured,enabled,sort,owner_id,private,bomb_pot,chip_economy,rake_percent,rake_cap,play_money)
            VALUES (?,?,?,?,?,?,0,?,?,?,?,0,1,0,?,1,?,?,?,?,0)`)
            .run(newId, name, row.game, row.category || 'Private', sb, bb, minBuyin, maxBuyin, seats, row.speed || 'Normal', user.id, bombPot, row.chip_economy ? 1 : 0, rake.rakePercent, rake.rakeCap);
          db.prepare('DELETE FROM tables WHERE id=? AND owner_id=? AND private=1').run(id, user.id);
          liveTables.delete(id);
          return { id: newId };
        },
      });
      const fresh = db.prepare('SELECT id,name,game,sb,bb,min_buyin,max_buyin,seats,rake_percent,rake_cap,chip_economy,bomb_pot FROM tables WHERE id=?').get(edited.id);
      json(res, 200, { ok: true, oldTableId: id, id: edited.id, table: fresh }); return true;
    }
    if (operation === 'rake') {
      if (!['cash', 'spin'].includes(kind) || !row.chip_economy) fail('Organizer Cash Chip table required.', 404);
      billing.requireMembership(user.id, 'organizer');
      if (kind === 'spin' && b.rakePercent === undefined) fail('Select Spin rake: 2%, 3%, 4% or 5%.');
      const rake = kind === 'spin' ? { rakePercent: organizerSpinOutcome(row.min_buyin, b.rakePercent).rakePercent, rakeCap: row.rake_cap } : validateCashRake(b), live = liveTables.get(id)?.table;
      if (kind === 'spin' && (db.prepare("SELECT 1 FROM organizer_chip_spin_tickets WHERE table_id=? AND state='issued'").get(id)
        || db.prepare("SELECT 1 FROM organizer_chip_spin_rounds WHERE table_id=? AND state IN ('waiting','committed','disputed')").get(id))) {
        fail('Finish or cancel the round and refund unused tickets before changing Spin rake.', 409);
      }
      if (billing.cashSession(user.id, id)?.active || live?.occupiedSeats().length || live?.handInProgress() || live?.reservations.size || live?.financialError
        || db.prepare("SELECT 1 FROM organizer_chip_sessions WHERE table_id=? AND status='open'").get(id)) {
        fail('Pause the table, cash out all players and clear seat reservations before changing rake.', 409);
      }
      if (row.rake_percent !== rake.rakePercent || row.rake_cap !== rake.rakeCap) {
        db.exec('BEGIN IMMEDIATE');
        try {
          db.prepare('UPDATE tables SET rake_percent=?,rake_cap=? WHERE id=?').run(rake.rakePercent, rake.rakeCap, id);
          db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)').run(user.login, kind === 'spin' ? 'organizer_spin_rake' : 'organizer_cash_rake', JSON.stringify({ tableId: id, ...rake }));
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
      }
      if (live) { Object.assign(live.cfg, rake, { rake_percent: rake.rakePercent }); Object.assign(live, rake); broadcastState(live); }
      json(res, 200, { ok: true, ...rake }); return true;
    }
    if (kind === 'cash' && operation === 'start') {
      json(res, 200, billing.startCash({ userId: user.id, tableId: id, idempotencyKey: b.idempotencyKey, freeWeekOnly: b.freeWeekOnly === true })); return true;
    }
    if (kind === 'cash' && operation === 'stop') {
      json(res, 200, billing.stopCash({ userId: user.id, tableId: id })); return true;
    }
    if (kind === 'cash' || operation !== 'reschedule') fail('Unsupported billing operation.', 404);
    const time = typeof b.startAt === 'string' ? Date.parse(b.startAt) : NaN;
    if (!Number.isFinite(time) || time <= Date.now()) fail('Choose a future start time.');
    const startAt = new Date(time).toISOString();
    const schedule = kind === 'spin' ? db.prepare('SELECT * FROM organizer_spin_schedule WHERE table_id=?').get(id) : row;
    if (!schedule) fail('This legacy Spin table has no scheduled launch.', 409);
    const live = liveTables.get(id)?.table;
    if (kind === 'tournament' ? row.status !== 'registering' || Date.parse(row.start_at) <= Date.now()
      : schedule.started_at || Date.parse(schedule.start_at) <= Date.now() || live?.spinStarted() || live?.occupiedSeats().length) {
      fail('Only an unstarted event without Spin seats can be rescheduled.', 409);
    }
    if (schedule.start_at === startAt) { json(res, 200, { ok: true, unchanged: true }); return true; }
    const result = billing.reschedule({ userId: user.id, kind, resourceId: id, idempotencyKey: b.idempotencyKey, startAt, freeWeekOnly: b.freeWeekOnly === true,
      change: () => {
        if (kind === 'tournament') db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(startAt, id);
        else db.prepare('UPDATE organizer_spin_schedule SET start_at=? WHERE table_id=?').run(startAt, id);
        return { id };
      } });
    json(res, 200, result); return true;
  };
}
