// SPDX-License-Identifier: AGPL-3.0-only
// Super Admin Player 360°, Live Table & Tournament Rescue, Sunday Crown, Attention Queue, and Stuck Flows Resolution.
import { recentHandsOf } from './admin-hands.js';
import { randomUUID } from 'node:crypto';
import { staffDossier, mayModerate, STAFF_REFUSED } from './admin-staff.js';
import { listStuckFlows } from './admin-stuck-flows.js';
import { changeEntry, isShortDeckBounty } from './short-deck-bounty.js';
import { usesFormatPlayWallet } from './play-wallet.js';
import { ensureTicketTable } from './typed-tickets.js';
import { ensureClubEntryRefunds } from './club-entry-refund.js';
import { membershipSource } from './owner-waiver.js';
import { WARN_DAYS } from './partner-health.js';
import { staffReviewsDue } from './staff-access.js';

const RECENT_HANDS = 20;

function fail(message, status = 400, code = 'admin_support_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

function safeAll(db, sql, ...params) {
  try { return db.prepare(sql).all(...params); } catch { return []; }
}

function safeGet(db, sql, ...params) {
  try { return db.prepare(sql).get(...params); } catch { return null; }
}

function safeCount(db, sql, ...params) {
  const row = safeGet(db, sql, ...params);
  return Number(row?.n || 0);
}

/** A count for the attention queue: null when it cannot be read, because 0 would mean "nothing waiting". */
function countOrUnknown(db, sql, ...params) {
  try { return Number(db.prepare(sql).get(...params).n); }
  catch (error) { console.error('admin attention count failed', error); return null; }
}

function reqText(value, label, min = 3, max = 500) {
  if (typeof value !== 'string') fail(`${label} is required.`);
  const clean = value.trim();
  if (clean.length < min || clean.length > max || /[\u0000-\u001f]/.test(clean)) {
    fail(`${label} must be ${min} to ${max} characters.`);
  }
  return clean;
}

function runInTx(db, work) {
  if (db.isTransaction) {
    db.exec('SAVEPOINT admin_support_tx');
    try {
      const out = work();
      db.exec('RELEASE SAVEPOINT admin_support_tx');
      return out;
    } catch (err) {
      try { db.exec('ROLLBACK TO SAVEPOINT admin_support_tx; RELEASE SAVEPOINT admin_support_tx'); } catch { /* ignore */ }
      throw err;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = work();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }
}

export function createAdminSupportRoutes({
  db,
  publicUser,
  liveTables,
  tournamentRooms,
  roomOwner,
  cashOutSeat,
  refundTournamentEntry,
  bountyMode,
  bounties,
  chatService,
  notifyUser,
  billing,
  organizerChips,
  organizerFunding,
  organizerFundingProviders,
  organizerChipSpin,
  nervixPayConnections,
  publishSundayCrowns,
  bjHands,
  crashRounds,
  json,
  requireAdmin,
  readBody,
  readLog,
  issue,
  isConfirmed,
  now = Date.now,
}) {
  ensureClubEntryRefunds(db);
  return async function handleAdminSupport(req, res, url) {
    const p = url.pathname;
    if (!p.startsWith('/api/admin/')) return false;

    const matchAttention = p === '/api/admin/attention' && req.method === 'GET';
    const matchUserDetails = p.match(/^\/api\/admin\/users\/(\d+)\/details$/);
    const matchUserTickets = p.match(/^\/api\/admin\/users\/(\d+)\/tickets$/);
    const matchUserMessage = p.match(/^\/api\/admin\/users\/(\d+)\/message$/);
    const matchTableLive = p.match(/^\/api\/admin\/tables\/([^/]+)\/live$/);
    const matchLiveKick = p.match(/^\/api\/admin\/live\/([^/]+)\/kick$/);
    const matchLiveAnnounce = p.match(/^\/api\/admin\/live\/([^/]+)\/announce$/);
    const matchTourneyControl = p.match(/^\/api\/admin\/tournaments\/([^/]+)\/control$/);
    const matchTourneyPause = p.match(/^\/api\/admin\/tournaments\/([^/]+)\/(pause|resume|announce|unregister)$/);
    const matchSundayCrown = p === '/api/admin/sunday-crown' || p === '/api/admin/sunday-crown/publish';
    const matchStuckSessionCredit = p.match(/^\/api\/admin\/marketplace\/chips\/session-credits\/([^/]+)\/resolve$/);
    const matchStuckFunding = p.match(/^\/api\/admin\/marketplace\/chips\/funding\/([^/]+)\/cancel$/);
    const matchStuckSessionClose = p.match(/^\/api\/admin\/marketplace\/chips\/sessions\/([^/]+)\/close$/);
    const matchStuckSpinAbort = p.match(/^\/api\/admin\/marketplace\/chips\/spin\/([^/]+)\/abort$/);

    const matched = matchAttention || matchUserDetails || matchUserTickets || matchUserMessage
      || matchTableLive || matchLiveKick || matchLiveAnnounce
      || matchTourneyControl || matchTourneyPause || matchSundayCrown
      || matchStuckSessionCredit || matchStuckFunding || matchStuckSessionClose || matchStuckSpinAbort;
    if (!matched) return false;

    const actor = requireAdmin(req, res);
    if (!actor) return true;

    try {
      // ---------- 1. Owner Attention Queue ----------
      if (matchAttention) {
        const nowMs = now();
        const nowIso = new Date(nowMs).toISOString();
        const stuck = listStuckFlows(db, nowMs);
        // The entry-order table exists only once a club takes online entries; without it nothing can be waiting.
        const hasClubOrders = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'club_entry_orders'").get();
        const clubRefundReviewOrders = !hasClubOrders ? 0 : countOrUnknown(db, `
          SELECT COUNT(*) AS n FROM club_entry_orders o
          LEFT JOIN club_entry_order_resolutions r ON r.order_id = o.id
          WHERE o.status = 'refund_required' AND r.order_id IS NULL
        `);
        const hasPaymentReviews = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'club_payment_reviews'").get();
        const clubPaymentReviews = !hasPaymentReviews ? 0 : countOrUnknown(db, 'SELECT COUNT(*) AS n FROM club_payment_reviews WHERE resolved_at IS NULL');
        const erroredNervixPayConnections = countOrUnknown(db, `
          SELECT COUNT(*) AS n FROM nervixpay_user_connections
          WHERE status IN ('error','denied','expired')
             OR (status = 'verified' AND credential_expires_at IS NOT NULL AND julianday(credential_expires_at) <= julianday(?))
        `, nowIso);

        json(res, 200, {
          checkedAt: nowIso,
          openReports: countOrUnknown(db, `SELECT COUNT(*) AS n FROM reports r ${actor.is_admin ? '' : 'JOIN users u ON u.id = r.target_id AND u.is_admin = 0 AND u.staff_role IS NULL '}WHERE r.status = 'open'`),
          pendingMarketplaceRequests: countOrUnknown(db, "SELECT COUNT(*) AS n FROM marketplace_requests WHERE status = 'pending'"),
          pendingCreatorSubmissions: countOrUnknown(db, "SELECT COUNT(*) AS n FROM contributor_submissions WHERE status = 'submitted'"),
          pendingPublishers: countOrUnknown(db, "SELECT COUNT(*) AS n FROM marketplace_publishers WHERE status = 'pending'"),
          paymentReviewOrders: countOrUnknown(db, "SELECT COUNT(*) AS n FROM marketplace_orders WHERE status = 'payment_review'"),
          clubRefundReviewOrders,
          clubPaymentReviews,
          stuckFlowsTotal: Object.keys(stuck.errors).length ? null : stuck.total,
          erroredNervixPayConnections,
          activeBlackjackHands: bjHands ? bjHands.size : 0,
          activeCrashRounds: crashRounds ? [...crashRounds.values()].filter((r) => r.status === 'live').length : 0,
          sundayCrownSeriesCount: countOrUnknown(db, 'SELECT COUNT(*) AS n FROM sunday_crown_series WHERE enabled = 1'),
          activeOrganizers: countOrUnknown(db, "SELECT COUNT(*) AS n FROM organizer_billing_memberships WHERE role = 'organizer' AND active = 1 AND julianday(expires_at) > julianday(?)", nowIso),
          activeCreators: countOrUnknown(db, "SELECT COUNT(*) AS n FROM organizer_billing_memberships WHERE role = 'contributor' AND active = 1 AND julianday(expires_at) > julianday(?)", nowIso),
          pendingClubMembers: countOrUnknown(db, "SELECT COUNT(*) AS n FROM organizer_club_members WHERE status = 'pending'"),
          finishedCampaigns: countOrUnknown(db, "SELECT COUNT(*) AS n FROM campaigns WHERE status = 'ended' AND seen_at IS NULL"),
          // Support staff cannot open these pages.
          ...(actor.is_admin ? {
            unexplainedCloses: countOrUnknown(db, "SELECT COUNT(*) AS n FROM daily_closes WHERE status = 'difference' AND note IS NULL"),
            openApprovals: countOrUnknown(db, "SELECT COUNT(*) AS n FROM approval_requests WHERE status = 'open' AND created_at >= ?", `${nowIso.slice(0, 10)}T00:00:00.000Z`),
            openAppeals: countOrUnknown(db, "SELECT COUNT(*) AS n FROM sanctions WHERE appeal_status = 'open'"),
            fairPlaySignals: countOrUnknown(db, "SELECT COUNT(*) AS n FROM fair_signals WHERE status = 'open' AND strength > 1"),
            staffReviews: staffReviewsDue(now()),
            clubsEnding: countOrUnknown(db, `SELECT COUNT(*) AS n FROM ${membershipSource(db)} m JOIN users u ON u.id = m.user_id AND u.banned = 0 AND u.deleted_at IS NULL
              LEFT JOIN organizer_auto_renewals r ON r.user_id = m.user_id LEFT JOIN organizer_billing_accounts a ON a.user_id = m.user_id
              WHERE m.role = 'organizer' AND m.active = 1 AND julianday(m.expires_at) > julianday(?) AND julianday(m.expires_at) <= julianday(?)
                AND (r.user_id IS NULL OR COALESCE(a.balance_cents, 0) < r.price_cents)`, nowIso, new Date(nowMs + WARN_DAYS * 86_400_000).toISOString()),
          } : {}),
          openSupportRequests: countOrUnknown(db, "SELECT COUNT(*) AS n FROM support_requests WHERE status = 'open'"),
        });
        return true;
      }

      // ---------- 2. Player 360° Details, Tickets & Direct Support Message ----------
      if (matchUserDetails && req.method === 'GET') {
        const userId = Number(matchUserDetails[1]);
        const row = safeGet(db, 'SELECT * FROM users WHERE id = ? AND deleted_at IS NULL', userId);
        if (!row) fail('User not found.', 404);
        // A colleague's page would show who reported them, and an administrator's their money.
        if (!mayModerate(actor, row)) fail(STAFF_REFUSED, 403);
        const nowIso = new Date(now()).toISOString();
        const orgMem = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'organizer'", userId);
        const creMem = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'contributor'", userId);

        const activeSessionsCount = safeCount(db, "SELECT COUNT(*) AS n FROM sessions WHERE user_id = ? AND julianday(expires_at) > julianday(?)", userId, nowIso);
        const liveSeats = [];
        if (liveTables) {
          for (const [tableId, entry] of liveTables.entries()) {
            const seat = entry.table.seatOf(userId);
            if (seat && seat.player) {
              liveSeats.push({
                tableId,
                tableName: entry.table.cfg?.name || tableId,
                tournamentId: entry.table.cfg?.tournamentId || null,
                seat: seat.index,
                stack: seat.player.stack,
                away: Boolean(seat.player.away),
                sittingOut: Boolean(seat.player.sittingOut),
              });
            }
          }
        }

        const tournamentsRegistered = safeAll(db, `
          SELECT r.tournament_id, r.entry_id, r.created_at, t.name, t.status, t.buyin, t.fee, t.play_money, t.chip_economy, t.start_at
          FROM tourney_regs r
          LEFT JOIN tournaments t ON t.id = r.tournament_id
          WHERE r.user_id = ?
          ORDER BY r.created_at DESC
          LIMIT 50
        `, userId);

        const tickets = safeAll(db, `
          SELECT ut.*, t.name AS target_name
          FROM user_tickets ut
          LEFT JOIN tournaments t ON t.id = ut.target_tournament_id
          WHERE ut.user_id = ?
          ORDER BY CASE ut.state WHEN 'issued' THEN 0 ELSE 1 END, ut.id DESC
          LIMIT 100
        `, userId);

        const clubMemberships = safeAll(db, `
          SELECT m.organizer_id, m.status, m.message, m.updated_at,
                 u.nick AS organizer_nick, cp.name AS club_name, cs.slug
          FROM organizer_club_members m
          LEFT JOIN users u ON u.id = m.organizer_id
          LEFT JOIN organizer_club_profiles cp ON cp.owner_id = m.organizer_id
          LEFT JOIN organizer_club_slugs cs ON cs.owner_id = m.organizer_id
          WHERE m.user_id = ?
          ORDER BY m.updated_at DESC
        `, userId);

        const rawChips = organizerChips ? (() => { try { return organizerChips.account(userId); } catch { return []; } })() : [];
        const chipBalances = rawChips.map((b) => ({
          ...b,
          organizer_nick: safeGet(db, 'SELECT nick FROM users WHERE id = ?', b.organizer_id)?.nick || null,
        }));

        const buybacks = safeAll(db, 'SELECT * FROM organizer_chip_buybacks WHERE requester_id = ? ORDER BY updated_at DESC LIMIT 30', userId);
        const fundingRequests = safeAll(db, 'SELECT * FROM organizer_funding_requests WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30', userId);
        const sessionCredits = safeAll(db, 'SELECT * FROM organizer_session_credits WHERE user_id = ? ORDER BY updated_at DESC LIMIT 30', userId);
        const clubEntryOrders = safeAll(db, `
          SELECT o.*, cp.name AS club_name,
                 CASE WHEN EXISTS (SELECT 1 FROM club_entry_refunds r WHERE r.order_id = o.id) THEN 'refunded' ELSE res.resolution END AS admin_resolution
          FROM club_entry_orders o
          LEFT JOIN organizer_club_profiles cp ON cp.owner_id = o.organizer_id
          LEFT JOIN club_entry_order_resolutions res ON res.order_id = o.id
          WHERE o.user_id = ?
          ORDER BY o.created_at DESC
          LIMIT 30
        `, userId);
        const clubCoupons = safeAll(db, 'SELECT * FROM club_coupons WHERE user_id = ? ORDER BY created_at DESC LIMIT 30', userId);
        const welcomeCoupons = safeAll(db, 'SELECT * FROM welcome_coupons WHERE user_id = ?', userId);
        const serviceBilling = billing ? (() => { try { return billing.account(userId); } catch { return null; } })() : null;
        const recentTransactions = safeAll(db, 'SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30', userId);
        const recentHands = recentHandsOf(db, userId, RECENT_HANDS);
        const reports = safeAll(db, `
          SELECT r.*, ru.nick AS reporter_nick, tu.nick AS target_nick
          FROM reports r
          LEFT JOIN users ru ON ru.id = r.reporter_id
          LEFT JOIN users tu ON tu.id = r.target_id
          WHERE (r.reporter_id = ? OR r.target_id = ?)${actor.is_admin ? '' : ' AND tu.is_admin = 0 AND tu.staff_role IS NULL'}
          ORDER BY r.id DESC
          LIMIT 30
        `, userId, userId);
        const nervixPayConnection = nervixPayConnections ? (() => { try { return nervixPayConnections.status(userId); } catch { return null; } })() : null;

        const dossier = {
          user: {
            ...publicUser(row),
            is_organizer: Boolean(orgMem && orgMem.active === 1 && Date.parse(orgMem.expires_at) > now()),
            is_creator: Boolean(creMem && creMem.active === 1 && Date.parse(creMem.expires_at) > now()),
          },
          activeSessionsCount,
          liveSeats,
          tournamentsRegistered,
          tickets,
          clubMemberships,
          chipBalances,
          buybacks,
          fundingRequests,
          sessionCredits,
          clubEntryOrders,
          clubCoupons,
          welcomeCoupons,
          serviceBilling,
          recentTransactions,
          recentHands,
          reports,
          nervixPayConnection,
        };
        readLog?.viewed(actor, 'view_player', `user ${userId}`);
        json(res, 200, actor.is_admin ? dossier : staffDossier(dossier, actor));
        return true;
      }

      if (matchUserTickets && req.method === 'POST') {
        const userId = Number(matchUserTickets[1]);
        const body = await readBody(req);
        const user = safeGet(db, 'SELECT id, tickets, deleted_at FROM users WHERE id = ?', userId);
        if (!user || user.deleted_at) fail('User not found.', 404);
        ensureTicketTable(db);
        const action = body?.action;
        const reason = reqText(body?.reason, 'Reason');

        if (action === 'grant') {
          const kind = body?.kind;
          if (!['value', 'seat'].includes(kind)) fail('Ticket kind must be value or seat.');
          let value = null;
          let targetTournamentId = null;
          if (kind === 'value') {
            value = Number(body?.value);
            if (!Number.isSafeInteger(value) || value < 1 || value > 1_000_000_000) {
              fail('Value ticket amount must be a positive whole integer.');
            }
          } else {
            targetTournamentId = String(body?.targetTournamentId || '').trim();
            if (!targetTournamentId || !safeGet(db, 'SELECT id FROM tournaments WHERE id = ?', targetTournamentId)) {
              fail('Valid target tournament is required for a seat ticket.');
            }
          }
          let expiresAt = null;
          if (body?.expiresAt) {
            const ms = Date.parse(String(body.expiresAt));
            if (!Number.isFinite(ms) || ms <= now()) fail('Expiry must be a future date/time.');
            expiresAt = new Date(ms).toISOString();
          }

          const ref = `admin:ticket:${randomUUID()}`;
          const target = targetTournamentId && db.prepare('SELECT * FROM tournaments WHERE id = ?').get(targetTournamentId);
          // A seat is worth its entry; free-play events price that in whole chips instead of hundredths.
          const worth = target ? (Number(target.buyin) + Number(target.fee)) * (usesFormatPlayWallet(target) ? 100 : 1) : value;
          const amounts = [{ currency: 'USD', amount: worth }];
          const refusal = issue.check(actor, amounts, { confirmed: isConfirmed(req) });
          if (refusal) { json(res, refusal.status, refusal.body); return true; }
          const created = runInTx(db, () => {
            issue.record(actor, amounts, 'ticket');
            db.prepare(`INSERT INTO user_tickets (user_id, kind, target_tournament_id, original_target_tournament_id, value, expires_at, state, source_reference)
              VALUES (?, ?, ?, ?, ?, ?, 'issued', ?)`)
              .run(userId, kind, targetTournamentId, targetTournamentId, value, expiresAt, ref);
            db.prepare('UPDATE users SET tickets = tickets + 1 WHERE id = ?').run(userId);
            const after = db.prepare('SELECT tickets FROM users WHERE id = ?').get(userId);
            db.prepare(`INSERT INTO transactions (user_id, kind, currency, amount, balance_after, memo, reference, tournament_id)
              VALUES (?, 'admin_ticket', 'TICKET', 1, ?, ?, ?, ?)`)
              .run(userId, Number(after?.tickets ?? 0), `Admin ticket grant by ${actor.login}: ${reason}`, ref, targetTournamentId);
            db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
              .run(actor.login, 'admin_ticket_grant', JSON.stringify({ userId, kind, value, targetTournamentId, expiresAt, reason }));
            return db.prepare('SELECT * FROM user_tickets WHERE user_id = ? AND source_reference = ?').get(userId, ref);
          });
          json(res, 200, { ok: true, ticket: created });
          return true;
        }

        if (action === 'revoke') {
          const ticketId = Number(body?.ticketId);
          if (!Number.isSafeInteger(ticketId) || ticketId < 1) fail('Valid ticketId is required.');
          runInTx(db, () => {
            const ticket = db.prepare("SELECT * FROM user_tickets WHERE id = ? AND user_id = ? AND state = 'issued'").get(ticketId, userId);
            if (!ticket) fail('Issued ticket not found.', 404);
            db.prepare("UPDATE user_tickets SET state = 'expired', updated_at = datetime('now') WHERE id = ?").run(ticketId);
            db.prepare('UPDATE users SET tickets = MAX(0, tickets - 1) WHERE id = ?').run(userId);
            const after = db.prepare('SELECT tickets FROM users WHERE id = ?').get(userId);
            db.prepare(`INSERT INTO transactions (user_id, kind, currency, amount, balance_after, memo, reference, tournament_id)
              VALUES (?, 'admin_ticket_revoke', 'TICKET', -1, ?, ?, ?, ?)`)
              .run(userId, Number(after?.tickets ?? 0), `Admin ticket revoke by ${actor.login}: ${reason}`, `admin:ticket_revoke:${ticketId}:${randomUUID()}`, ticket.target_tournament_id);
            db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
              .run(actor.login, 'admin_ticket_revoke', JSON.stringify({ userId, ticketId, reason }));
          });
          json(res, 200, { ok: true, ticketId });
          return true;
        }

        fail('Ticket action must be grant or revoke.');
      }

      if (matchUserMessage && req.method === 'POST') {
        const userId = Number(matchUserMessage[1]);
        const body = await readBody(req);
        const sender = requireAdmin(req, res); // The role may have been taken away while the body arrived.
        if (!sender) return true;
        if (sender.chat_muted) fail('Chat is muted for this account, so it cannot send messages.', 403);
        const text = reqText(body?.message, 'Message', 1, 500);
        const target = safeGet(db, 'SELECT id, nick, is_admin, staff_role, deleted_at FROM users WHERE id = ?', userId);
        if (!target || target.deleted_at) fail('Recipient not found.', 404);
        if (!mayModerate(sender, target)) fail(STAFF_REFUSED, 403);
        const info = db.prepare('INSERT INTO direct_messages (from_id, to_id, body) VALUES (?, ?, ?)').run(actor.id, userId, text);
        const messageId = Number(info.lastInsertRowid);
        notifyUser?.(userId, { type: 'dm', from_id: actor.id, nick: actor.nick, messageId });
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_support_message', JSON.stringify({ targetId: userId, messageId, length: text.length }));
        json(res, 200, { ok: true, messageId, target: { id: target.id, nick: target.nick } });
        return true;
      }

      // ---------- 3. Live Cash Table Control ----------
      if (matchTableLive && req.method === 'GET') {
        const tableId = decodeURIComponent(matchTableLive[1]);
        const tableRow = safeGet(db, 'SELECT * FROM tables WHERE id = ?', tableId);
        const entry = liveTables?.get?.(tableId) || null;
        if (!tableRow && !entry) fail('Table not found.', 404);
        const live = entry?.table || null;
        const seated = live
          ? live.occupiedSeats().map((s) => ({
            seat: s.index,
            id: s.player.id,
            nick: s.player.nick,
            stack: s.player.stack,
            isBot: Boolean(s.player.isBot),
            away: Boolean(s.player.away),
            sittingOut: Boolean(s.player.sittingOut),
            inHand: Boolean(s.player.inHand),
          }))
          : [];
        let reconcile = null;
        if (tableRow?.chip_economy && tableRow?.owner_id && organizerChips?.reconcileTable) {
          try { reconcile = organizerChips.reconcileTable(tableRow.owner_id, tableId); } catch { reconcile = null; }
        }
        json(res, 200, {
          table: tableRow || { id: tableId, name: live?.cfg?.name || tableId, game: live?.cfg?.game || 'cash', chip_economy: live?.cfg?.chip_economy ? 1 : 0 },
          live: live ? {
            running: true,
            handNo: Number(live.handNo || 0),
            street: live.street || 'idle',
            pot: Number(live.pot || 0),
            handInProgress: Boolean(live.handInProgress()),
            connections: entry.clients ? entry.clients.size : 0,
            financialError: live.financialError || null,
            seated,
          } : { running: false, seated: [] },
          reconcile,
        });
        return true;
      }

      if (matchLiveKick && req.method === 'POST') {
        const tableId = decodeURIComponent(matchLiveKick[1]);
        const body = await readBody(req);
        const userId = Number(body?.userId);
        if (!userId && body?.userId !== 0) fail('Target userId is required.');
        const reason = reqText(body?.reason, 'Reason');
        const entry = liveTables?.get?.(tableId);
        if (!entry) fail('Table is not running.', 404);
        const targetId = Number.isSafeInteger(userId) && userId > 0 ? userId : String(body.userId);
        const seat = entry.table.seatOf(targetId);
        if (!seat) fail('Player is not seated at this table.', 404);
        cashOutSeat(entry.table, targetId, `Removed by admin: ${reason}`);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_table_kick', JSON.stringify({ tableId, userId: targetId, reason }));
        json(res, 200, { ok: true, tableId, userId: targetId });
        return true;
      }

      if (matchLiveAnnounce && req.method === 'POST') {
        const tableId = decodeURIComponent(matchLiveAnnounce[1]);
        const body = await readBody(req);
        const msg = reqText(body?.message, 'Announcement', 1, 250);
        const entry = liveTables?.get?.(tableId);
        if (!entry) fail('Table is not running.', 404);
        const text = `[Admin] ${msg}`;
        let line = null;
        if (chatService?.addSystemLine) {
          line = chatService.addSystemLine(tableId, text);
        }
        if (!line) {
          db.prepare('INSERT INTO chat_messages (user_id, nick, table_id, channel, message) VALUES (?, ?, ?, ?, ?)')
            .run(actor.id, actor.nick, tableId, `table:${tableId}`, text);
        }
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_table_announce', JSON.stringify({ tableId, message: msg }));
        json(res, 200, { ok: true, tableId });
        return true;
      }

      // ---------- 4. Tournament Live Control & Sunday Crown ----------
      if (matchTourneyControl && req.method === 'GET') {
        const id = decodeURIComponent(matchTourneyControl[1]);
        const tournament = safeGet(db, 'SELECT * FROM tournaments WHERE id = ?', id);
        if (!tournament) fail('Tournament not found.', 404);
        const room = tournamentRooms?.get?.(id) || null;
        const entrants = safeAll(db, `
          SELECT r.user_id, r.entry_id, r.created_at, u.login, u.nick, u.banned
          FROM tourney_regs r
          LEFT JOIN users u ON u.id = r.user_id
          WHERE r.tournament_id = ?
          ORDER BY r.created_at ASC
          LIMIT 500
        `, id);
        const flights = room ? room.flights.map((f) => {
          const entry = liveTables?.get?.(f.id);
          const tbl = entry?.table;
          return {
            index: f.index,
            tableId: f.id,
            handNo: tbl ? Number(tbl.handNo || 0) : 0,
            street: tbl?.street || 'idle',
            players: tbl ? tbl.occupiedSeats().length : 0,
            connections: entry?.clients ? entry.clients.size : 0,
          };
        }) : [];

        json(res, 200, {
          tournament,
          room: room ? {
            running: true,
            level: Number(room.tournament?.level || 1),
            paused: Boolean(room.adminPaused),
            pausedAt: room.adminPausedAt || null,
            pauseReason: room.adminPauseReason || '',
            playersLeft: room.alivePlayers ? room.alivePlayers().length : 0,
            finished: Array.isArray(room.finished) ? room.finished.length : 0,
            winner: room.winner || null,
            flights,
          } : { running: false, flights: [] },
          entrants,
        });
        return true;
      }

      if (matchTourneyPause && req.method === 'POST') {
        const id = decodeURIComponent(matchTourneyPause[1]);
        const op = matchTourneyPause[2];
        const body = await readBody(req);
        if (!requireAdmin(req, res)) return true; // The role may have been taken away while the body arrived.
        const runOf = (eventId) => safeGet(db, 'SELECT run_id FROM tournaments WHERE id = ?', eventId)?.run_id; // Who ran it may not enter it: staffEntryRefusal.

        if (op === 'pause' || op === 'resume') {
          const room = tournamentRooms?.get?.(id);
          if (!room) fail('Tournament room is not running.', 404);
          const reason = op === 'pause' ? reqText(body?.reason || 'Paused by operator', 'Reason', 3, 500) : String(body?.reason || '').trim();
          const result = op === 'pause' ? room.pauseByAdmin(reason, now()) : room.resumeByAdmin(now());
          if (!result.ok) fail(`Cannot ${op} tournament: ${result.reason}`, 409);
          try { roomOwner?.save?.(room); } catch (error) { console.error(`tournament ${id} ${op} could not be saved`, error); }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, `admin_tournament_${op}`, JSON.stringify({ id, run: runOf(id), reason }));
          json(res, 200, result);
          return true;
        }

        if (op === 'announce') {
          const room = tournamentRooms?.get?.(id);
          if (!room) fail('Tournament room is not running.', 404);
          const msg = reqText(body?.message, 'Announcement', 1, 250);
          const text = `[Tournament Admin] ${msg}`;
          let delivered = 0;
          for (const flight of room.flights) {
            if (chatService?.addSystemLine) {
              chatService.addSystemLine(flight.id, text);
              delivered += 1;
            }
          }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_tournament_announce', JSON.stringify({ id, run: runOf(id), delivered, message: msg }));
          json(res, 200, { ok: true, id, delivered });
          return true;
        }

        if (op === 'unregister') {
          const userId = Number(body?.userId);
          if (!Number.isSafeInteger(userId) || userId < 1) fail('Valid userId is required.');
          const reason = reqText(body?.reason, 'Reason');
          const t = safeGet(db, 'SELECT * FROM tournaments WHERE id = ?', id);
          if (!t) fail('Tournament not found.', 404);
          if (t.status !== 'registering') fail('Only registering tournaments support single-player unregistration.', 409);
          if (t.chip_economy) fail('Manage Cash Chip tournament tickets through the Cash Chip workflow.', 409);
          const reg = safeGet(db, 'SELECT * FROM tourney_regs WHERE tournament_id = ? AND user_id = ?', id, userId);
          if (!reg) fail('Player is not registered in this tournament.', 404);

          // Short Deck Bounty keeps its own entry record, so its own cancellation refunds it.
          if (isShortDeckBounty(t)) {
            try { changeEntry(db, t, userId, { cancel: true }); } catch (error) { fail(error.message, 409); }
          } else refundTournamentEntry(userId, t, bountyMode?.(t) && bounties ? { bounty: (uid) => bounties.withdraw(t, uid) } : {});
          try { db.prepare('DELETE FROM tournament_reentries WHERE tournament_id = ? AND user_id = ?').run(id, userId); } catch { /* ignore */ }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_tournament_unregister', JSON.stringify({ id, run: t.run_id, userId, reason }));
          json(res, 200, { ok: true, id, userId });
          return true;
        }
      }

      if (matchSundayCrown) {
        if (p === '/api/admin/sunday-crown' && req.method === 'GET') {
          const series = safeAll(db, `
            SELECT s.*, u.login, u.nick, cp.name AS club_name, cs.slug
            FROM sunday_crown_series s
            LEFT JOIN users u ON u.id = s.owner_id
            LEFT JOIN organizer_club_profiles cp ON cp.owner_id = s.owner_id
            LEFT JOIN organizer_club_slugs cs ON cs.owner_id = s.owner_id
            ORDER BY s.owner_id
          `);
          const events = safeAll(db, `
            SELECT e.*, t.name, t.status, t.entrants, t.enabled, u.nick AS organizer_nick, cs.slug
            FROM sunday_crown_events e
            LEFT JOIN tournaments t ON t.id = e.tournament_id
            LEFT JOIN users u ON u.id = e.owner_id
            LEFT JOIN organizer_club_slugs cs ON cs.owner_id = e.owner_id
            ORDER BY e.start_at DESC
            LIMIT 50
          `);
          json(res, 200, { series, events });
          return true;
        }
        if (p === '/api/admin/sunday-crown/publish' && req.method === 'POST') {
          if (typeof publishSundayCrowns !== 'function') fail('Sunday Crown service unavailable.', 503);
          publishSundayCrowns(db, now());
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_sunday_crown_publish', JSON.stringify({ at: new Date(now()).toISOString() }));
          json(res, 200, { ok: true });
          return true;
        }
        fail('Method not allowed.', 405);
      }

      // ---------- 5. Actionable Stuck Flow Resolution Routes ----------
      if (matchStuckSessionCredit && req.method === 'POST') {
        const creditId = decodeURIComponent(matchStuckSessionCredit[1]);
        const body = await readBody(req);
        const action = body?.action;
        if (!['cancel', 'mark_settled'].includes(action)) fail('Action must be cancel or mark_settled.');
        const reason = reqText(body?.reason, 'Reason', 8, 1000);

        const result = runInTx(db, () => {
          const r = safeGet(db, 'SELECT * FROM organizer_session_credits WHERE id = ?', creditId);
          if (!r) fail('Session credit not found.', 404);
          if (!['active', 'awaiting_payment'].includes(r.state)) fail('Only active or awaiting_payment session credits can be resolved.', 409);

          let reclaimed = 0;
          if (r.state === 'active') {
            if (safeGet(db, "SELECT 1 FROM organizer_chip_sessions WHERE organizer_id = ? AND user_id = ? AND status = 'open'", r.organizer_id, r.user_id)) {
              fail('Close open Cash Chip table seats for this borrower first.', 409);
            }
            const wallet = safeGet(db, 'SELECT balance FROM organizer_chip_accounts WHERE organizer_id = ? AND account_key = ?', r.organizer_id, `wallet:${r.user_id}`)?.balance || 0;
            reclaimed = Math.min(Number(wallet), Number(r.amount));
            if (reclaimed > 0 && organizerChips?.moveInTransaction) {
              organizerChips.moveInTransaction({
                organizerId: r.organizer_id,
                from: `wallet:${r.user_id}`,
                to: `wallet:${r.organizer_id}`,
                amount: reclaimed,
                kind: 'session_credit_reclaim',
                reference: `session-credit:${r.id}:reclaim`,
              });
            }
          }
          const nextState = action === 'mark_settled' ? 'paid' : 'declined';
          db.prepare('UPDATE organizer_session_credits SET state = ?, returned_chips = COALESCE(returned_chips, ?), used_chips = COALESCE(used_chips, ?), updated_at = ? WHERE id = ?')
            .run(nextState, reclaimed, Math.max(0, Number(r.amount) - reclaimed), new Date(now()).toISOString(), r.id);
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_stuck_session_credit_resolved', JSON.stringify({ creditId: r.id, action, nextState, reclaimed, reason }));
          return { ok: true, id: r.id, state: nextState, reclaimed };
        });
        json(res, 200, result);
        return true;
      }

      if (matchStuckFunding && req.method === 'POST') {
        const requestId = decodeURIComponent(matchStuckFunding[1]);
        const body = await readBody(req);
        const reason = reqText(body?.reason, 'Reason', 8, 1000);
        const row = safeGet(db, 'SELECT * FROM organizer_funding_requests WHERE id = ?', requestId);
        if (!row) fail('Funding request not found.', 404);
        if (row.state !== 'offered') fail('Only offered funding requests can be cancelled.', 409);
        if (!organizerFunding?.cancel) fail('Organizer funding service unavailable.', 503);

        let providerClearance = null;
        const savedLink = safeGet(db, 'SELECT * FROM organizer_funding_provider_links WHERE request_id = ?', row.id);
        if (savedLink && organizerFundingProviders?.forOrganizer) {
          const provider = organizerFundingProviders.forOrganizer(row.organizer_id);
          const viewRow = { id: row.id, organizerId: row.organizer_id, paymentLinkId: row.payment_link_id };
          await provider.disableLink(viewRow, db);
          providerClearance = await provider.clearance(viewRow, db);
          if (providerClearance.status !== 'terminal_unpaid') {
            fail(`Provider clearance returned "${providerClearance.status}"; cannot cancel while payment is not terminal_unpaid.`, 409);
          }
        }
        const cancelled = organizerFunding.cancel({ userId: row.organizer_id, id: row.id, providerClearance });
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_stuck_funding_cancelled', JSON.stringify({ requestId: row.id, organizerId: row.organizer_id, reason }));
        json(res, 200, { ok: true, funding: cancelled });
        return true;
      }

      if (matchStuckSessionClose && req.method === 'POST') {
        const sessionId = decodeURIComponent(matchStuckSessionClose[1]);
        const body = await readBody(req);
        const reason = reqText(body?.reason, 'Reason', 8, 1000);
        const session = safeGet(db, 'SELECT * FROM organizer_chip_sessions WHERE session_id = ?', sessionId);
        if (!session) fail('Cash Chip session not found.', 404);
        if (session.status !== 'open') fail('Session is already closed.', 409);
        const liveEntry = liveTables?.get?.(session.table_id);
        if (liveEntry?.table?.seatOf?.(session.user_id)) {
          fail('Player is currently seated at the live table. Kick the player from the live table instead.', 409);
        }
        if (!organizerChips?.closeSeat) fail('Organizer chips service unavailable.', 503);
        const closed = organizerChips.closeSeat({
          organizerId: session.organizer_id,
          userId: session.user_id,
          tableId: session.table_id,
          sessionId: session.session_id,
          remaining: Number(session.held),
        });
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_stuck_chip_session_closed', JSON.stringify({ sessionId, organizerId: session.organizer_id, userId: session.user_id, held: session.held, reason }));
        json(res, 200, { ok: true, sessionId, ...closed });
        return true;
      }

      if (matchStuckSpinAbort && req.method === 'POST') {
        const roundId = decodeURIComponent(matchStuckSpinAbort[1]);
        const body = await readBody(req);
        const reason = reqText(body?.reason, 'Reason', 8, 1000);
        const round = safeGet(db, 'SELECT * FROM organizer_chip_spin_rounds WHERE id = ?', roundId);
        if (!round) fail('Spin round not found.', 404);
        if (!['waiting', 'committed'].includes(round.state)) {
          fail('Only waiting or committed Spin rounds can be aborted.', 409);
        }
        const liveEntry = liveTables?.get?.(round.table_id);
        if (liveEntry?.table?.handInProgress?.()) {
          fail('Wait for the live hand at this Spin table to finish before aborting.', 409);
        }
        if (!organizerChipSpin?.abortRound) fail('Organizer chip spin service unavailable.', 503);
        const aborted = organizerChipSpin.abortRound(round.table_id);
        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_stuck_spin_aborted', JSON.stringify({ roundId, tableId: round.table_id, reason }));
        json(res, 200, { ok: true, round: aborted });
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
