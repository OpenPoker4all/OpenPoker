// SPDX-License-Identifier: AGPL-3.0-only
// Super Admin Organizers Support & Rescue routes.
// Manages organizer memberships, auto-renewals, club profiles/subdomains, members, Cash Chips & Sunday Crown.
import { ensureClubEntryRefunds } from './club-entry-refund.js';
import { moneyByMonth, organizerHealth } from './partner-health.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function fail(message, status = 400, code = 'admin_organizers_invalid') {
  throw Object.assign(new Error(message), { status, code });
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

function defaultNextSundayUtc(nowMs) {
  const d = new Date(nowMs);
  const utcMidnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const day = new Date(utcMidnight).getUTCDay();
  const offsetDays = day === 0 ? 7 : 7 - day;
  return new Date(utcMidnight + offsetDays * 86_400_000).toISOString().slice(0, 10);
}

export function createAdminOrganizersRoutes({
  db,
  billing,
  organizerClubs,
  organizerChips,
  tenantSubdomains,
  nervixPayConnections,
  publishSundayCrowns,
  enableSundayCrown,
  liveTables,
  json,
  requireAdmin,
  readBody,
  now = Date.now,
}) {
  ensureClubEntryRefunds(db);
  function listOrganizerIds() {
    const ids = new Set();
    for (const r of safeAll(db, "SELECT user_id AS id FROM organizer_billing_memberships WHERE role = 'organizer'")) ids.add(Number(r.id));
    for (const r of safeAll(db, 'SELECT owner_id AS id FROM organizer_club_profiles')) ids.add(Number(r.id));
    for (const r of safeAll(db, 'SELECT owner_id AS id FROM organizer_club_slugs')) ids.add(Number(r.id));
    return [...ids].filter((id) => Number.isSafeInteger(id) && id > 0);
  }

  function summarizeOrganizer(id) {
    const user = safeGet(db, 'SELECT id, login, nick, email, avatar, banned, chat_muted, created_at, deleted_at FROM users WHERE id = ?', id);
    if (!user || user.deleted_at) return null;

    const membershipRow = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'organizer'", id);
    const active = Boolean(membershipRow && membershipRow.active === 1 && Date.parse(membershipRow.expires_at) > now());
    const autoRenewRow = safeGet(db, 'SELECT due_at, price_cents FROM organizer_auto_renewals WHERE user_id = ?', id);
    const billingAccount = billing ? (() => { try { return billing.account(id); } catch { return null; } })() : null;
    const clubProfile = safeGet(db, 'SELECT name, description, entry_fee_cents, created_at, updated_at FROM organizer_club_profiles WHERE owner_id = ?', id);
    const chipSettings = safeGet(db, 'SELECT chip_unit, chip_unit_note, updated_at FROM organizer_club_chip_settings WHERE owner_id = ?', id);
    const slugRow = safeGet(db, 'SELECT slug, updated_at, last_renamed_at FROM organizer_club_slugs WHERE owner_id = ?', id);
    const aliases = safeAll(db, 'SELECT slug FROM organizer_club_slug_aliases WHERE owner_id = ?', id).map((a) => a.slug);

    const memberCounts = {
      approved: Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_club_members WHERE organizer_id = ? AND status = 'approved'", id)?.n || 0),
      pending: Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_club_members WHERE organizer_id = ? AND status = 'pending'", id)?.n || 0),
      rejected: Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_club_members WHERE organizer_id = ? AND status = 'rejected'", id)?.n || 0),
    };

    const privateTablesCount = Number(safeGet(db, 'SELECT COUNT(*) AS n FROM tables WHERE owner_id = ? AND private = 1', id)?.n || 0);
    const privateTourneysCount = Number(safeGet(db, 'SELECT COUNT(*) AS n FROM tournaments WHERE owner_id = ? AND private = 1', id)?.n || 0);
    const openBuybacks = Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_chip_buybacks WHERE organizer_id = ? AND state IN ('requested','reported','disputed')", id)?.n || 0);
    const openFunding = Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_funding_requests WHERE organizer_id = ? AND state IN ('requested','offered')", id)?.n || 0);
    const openSessionCredits = Number(safeGet(db, "SELECT COUNT(*) AS n FROM organizer_session_credits WHERE organizer_id = ? AND state IN ('proposed','active','awaiting_payment')", id)?.n || 0);

    const chipSupply = organizerChips ? (() => { try { return organizerChips.supply(id); } catch { return { minted: 0, burned: 0, circulating: 0 }; } })() : { minted: 0, burned: 0, circulating: 0 };
    const nervixConn = nervixPayConnections ? (() => { try { return nervixPayConnections.status(id); } catch { return null; } })() : null;
    const sundayCrown = safeGet(db, 'SELECT first_sunday, last_start, enabled FROM sunday_crown_series WHERE owner_id = ?', id);

    const summary = {
      userId: user.id,
      login: user.login,
      nick: user.nick,
      email: user.email || '',
      avatar: user.avatar || '',
      banned: Boolean(user.banned),
      chatMuted: Boolean(user.chat_muted),
      createdAt: user.created_at,
      membership: {
        active,
        rawActive: Boolean(membershipRow?.active),
        expiresAt: membershipRow?.expires_at || null,
        autoRenew: Boolean(autoRenewRow),
        autoRenewDueAt: autoRenewRow?.due_at || null,
        autoRenewPriceCents: autoRenewRow?.price_cents || null,
      },
      billing: {
        balanceCents: Number(billingAccount?.balance_cents ?? 0),
        feeCreditCents: Number(billingAccount?.fee_credit_cents ?? 0),
        serviceOnlyCents: Number(billingAccount?.service_only_cents ?? 0),
      },
      club: {
        configured: Boolean(clubProfile),
        name: clubProfile?.name || user.nick,
        description: clubProfile?.description || '',
        entryFeeCents: Number(clubProfile?.entry_fee_cents ?? 0),
        chipUnit: chipSettings?.chip_unit || 'PTS',
        chipUnitNote: chipSettings?.chip_unit_note || '',
        slug: slugRow?.slug || null,
        aliases,
        previewPath: slugRow?.slug ? `/c/${slugRow.slug}` : null,
      },
      counts: {
        ...memberCounts,
        privateTables: privateTablesCount,
        privateTournaments: privateTourneysCount,
        openBuybacks,
        openFunding,
        openSessionCredits,
        attention: memberCounts.pending + openBuybacks + openFunding + openSessionCredits,
      },
      chipSupply,
      nervixPay: nervixConn ? {
        status: nervixConn.status,
        merchantId: nervixConn.merchantId,
        mode: nervixConn.mode,
        lastError: nervixConn.lastError,
        credentialExpiresAt: nervixConn.credentialExpiresAt,
      } : null,
      sundayCrown: sundayCrown ? {
        enabled: Boolean(sundayCrown.enabled),
        firstSunday: sundayCrown.first_sunday,
        lastStart: sundayCrown.last_start,
      } : { enabled: false, firstSunday: null, lastStart: null },
      isCovered: Boolean(billingAccount?.owner_waiver),
    };
    return { ...summary, health: organizerHealth(summary, now()) };
  }

  /** What the club took in entry fees, by month, and what it paid OpenPlayers. */
  function moneyOf(id) {
    const entries = safeAll(db, `SELECT p.received_at AS at, p.fee_cents AS "in", 0 AS out FROM club_entry_payments p JOIN club_entry_orders o ON o.id = p.order_id WHERE o.organizer_id = ? AND p.outcome = 'settled'
      UNION ALL SELECT r.created_at, 0, p.fee_cents FROM club_entry_refunds r JOIN club_entry_payments p ON p.order_id = r.order_id JOIN club_entry_orders o ON o.id = r.order_id WHERE o.organizer_id = ? AND p.outcome = 'settled'`, id, id);
    const service = safeAll(db, 'SELECT created_at AS at, MAX(amount_cents, 0) AS "in", MAX(-amount_cents, 0) AS out FROM organizer_billing_ledger WHERE user_id = ?', id);
    return { entries: moneyByMonth(entries), service: moneyByMonth(service) };
  }
  return async function handleAdminOrganizers(req, res, url) {
    const p = url.pathname;
    if (p !== '/api/admin/organizers' && !p.startsWith('/api/admin/organizers/')) return false;
    // Defer POST /api/admin/organizers (creating a brand-new organizer) to admin-provisioning.js
    if (p === '/api/admin/organizers' && req.method === 'POST') return false;

    const actor = requireAdmin(req, res);
    if (!actor) return true;

    try {
      if (p === '/api/admin/organizers' && req.method === 'GET') {
        const q = (url.searchParams.get('q') || '').trim().toLowerCase();
        const status = (url.searchParams.get('status') || 'all').trim();
        let rows = listOrganizerIds().map(summarizeOrganizer).filter(Boolean);
        if (status === 'active') rows = rows.filter((r) => r.membership.active);
        else if (status === 'attention') rows = rows.filter((r) => r.health.level !== 'good');
        else if (status === 'expired') rows = rows.filter((r) => !r.membership.active);
        if (q) {
          rows = rows.filter((r) =>
            String(r.userId) === q
            || (r.login || '').toLowerCase().includes(q)
            || (r.nick || '').toLowerCase().includes(q)
            || (r.club.name || '').toLowerCase().includes(q)
            || (r.club.slug || '').toLowerCase().includes(q));
        }
        rows.sort((a, b) => (b.counts.attention - a.counts.attention) || (a.userId - b.userId));
        json(res, 200, { organizers: rows });
        return true;
      }

      const idMatch = p.match(/^\/api\/admin\/organizers\/(\d+)(?:\/(membership|club|sunday-crown|members\/(\d+)))?$/);
      if (!idMatch) return false;
      const organizerId = Number(idMatch[1]);
      if (!Number.isSafeInteger(organizerId) || organizerId < 1) fail('Invalid organizer ID.');
      const actionPath = idMatch[2];
      const memberUserId = idMatch[3] ? Number(idMatch[3]) : null;

      if (!actionPath && req.method === 'GET') {
        const summary = summarizeOrganizer(organizerId);
        if (!summary) fail('Organizer not found.', 404);

        const billingLedger = safeAll(db, 'SELECT * FROM organizer_billing_ledger WHERE user_id = ? ORDER BY id DESC LIMIT 50', organizerId);
        const members = safeAll(db, `
          SELECT m.organizer_id, m.user_id, m.status, m.message, m.created_at, m.updated_at,
                 u.login, u.nick, u.banned,
                 v.stars AS vote_stars
          FROM organizer_club_members m
          LEFT JOIN users u ON u.id = m.user_id
          LEFT JOIN organizer_club_votes v ON v.organizer_id = m.organizer_id AND v.user_id = m.user_id
          WHERE m.organizer_id = ?
          ORDER BY CASE m.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, m.updated_at DESC
          LIMIT 200
        `, organizerId);

        const tables = safeAll(db, 'SELECT * FROM tables WHERE owner_id = ? AND private = 1 ORDER BY sort, id', organizerId).map((t) => {
          const live = liveTables?.get?.(t.id)?.table;
          let reconcile = null;
          if (t.chip_economy && organizerChips?.reconcileTable) {
            try { reconcile = organizerChips.reconcileTable(organizerId, t.id); } catch { reconcile = null; }
          }
          return {
            ...t,
            occupied: live ? live.occupiedSeats().length : 0,
            handInProgress: live ? Boolean(live.handInProgress()) : false,
            reconcile,
          };
        });

        const tournaments = safeAll(db, 'SELECT * FROM tournaments WHERE owner_id = ? AND private = 1 ORDER BY start_at DESC LIMIT 100', organizerId);
        const chipGrants = safeAll(db, 'SELECT * FROM organizer_chip_grants WHERE organizer_id = ? ORDER BY created_at DESC LIMIT 50', organizerId);
        const chipSessions = safeAll(db, `
          SELECT s.*, u.login, u.nick
          FROM organizer_chip_sessions s
          LEFT JOIN users u ON u.id = s.user_id
          WHERE s.organizer_id = ?
          ORDER BY CASE s.status WHEN 'open' THEN 0 ELSE 1 END, s.opened_at DESC
          LIMIT 50
        `, organizerId);
        const buybacks = safeAll(db, `
          SELECT b.*, u.login AS requester_login, u.nick AS requester_nick
          FROM organizer_chip_buybacks b
          LEFT JOIN users u ON u.id = b.requester_id
          WHERE b.organizer_id = ?
          ORDER BY b.updated_at DESC
          LIMIT 50
        `, organizerId);
        const fundingRequests = safeAll(db, `
          SELECT f.*, u.login AS user_login, u.nick AS user_nick
          FROM organizer_funding_requests f
          LEFT JOIN users u ON u.id = f.user_id
          WHERE f.organizer_id = ?
          ORDER BY f.updated_at DESC
          LIMIT 50
        `, organizerId);
        const sessionCredits = safeAll(db, `
          SELECT sc.*, u.login AS user_login, u.nick AS user_nick
          FROM organizer_session_credits sc
          LEFT JOIN users u ON u.id = sc.user_id
          WHERE sc.organizer_id = ?
          ORDER BY sc.updated_at DESC
          LIMIT 50
        `, organizerId);
        const diamondOffer = safeGet(db, 'SELECT * FROM organizer_diamond_offers WHERE organizer_id = ?', organizerId);
        const diamondRequests = safeAll(db, `
          SELECT r.*, u.login AS user_login, u.nick AS user_nick
          FROM organizer_diamond_requests r
          LEFT JOIN users u ON u.id = r.user_id
          WHERE r.organizer_id = ?
          ORDER BY r.created_at DESC
          LIMIT 50
        `, organizerId);
        const clubEntryOrders = safeAll(db, `
          SELECT o.*, u.login AS user_login, u.nick AS user_nick, r.created_at AS refunded_at
          FROM club_entry_orders o
          LEFT JOIN club_entry_refunds r ON r.order_id = o.id
          LEFT JOIN users u ON u.id = o.user_id
          WHERE o.organizer_id = ?
          ORDER BY o.created_at DESC
          LIMIT 50
        `, organizerId);
        const sundayCrownEvents = safeAll(db, `
          SELECT e.tournament_id, e.start_at, t.name, t.status, t.entrants
          FROM sunday_crown_events e
          LEFT JOIN tournaments t ON t.id = e.tournament_id
          WHERE e.owner_id = ?
          ORDER BY e.start_at DESC
          LIMIT 20
        `, organizerId);

        json(res, 200, {
          organizer: summary,
          money: moneyOf(organizerId),
          billingLedger,
          members,
          tables,
          tournaments,
          chipGrants,
          chipSessions,
          buybacks,
          fundingRequests,
          sessionCredits,
          diamondOffer,
          diamondRequests,
          clubEntryOrders,
          sundayCrownEvents,
        });
        return true;
      }

      if (req.method !== 'POST') fail('Method not allowed.', 405);
      const body = await readBody(req);

      if (actionPath === 'membership') {
        const action = body?.action;
        if (!['grant', 'extend', 'suspend', 'disable_autorenew'].includes(action)) {
          fail('Membership action must be grant, extend, suspend, or disable_autorenew.');
        }
        const reason = reqReason(body?.reason);
        const daysRaw = body?.days === undefined ? 30 : Number(body.days);
        if (!Number.isSafeInteger(daysRaw) || daysRaw < 1 || daysRaw > 3650) {
          fail('Days must be a whole number between 1 and 3650.');
        }
        const user = safeGet(db, 'SELECT id, login, nick, deleted_at FROM users WHERE id = ?', organizerId);
        if (!user || user.deleted_at) fail('User not found.', 404);

        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        let expiresAt = null;
        let activeAfter = false;
        try {
          const current = safeGet(db, "SELECT active, expires_at FROM organizer_billing_memberships WHERE user_id = ? AND role = 'organizer'", organizerId);
          if (action === 'grant' || action === 'extend') {
            const baseMs = action === 'extend' && current?.expires_at && Date.parse(current.expires_at) > now()
              ? Date.parse(current.expires_at)
              : now();
            expiresAt = new Date(baseMs + daysRaw * 86_400_000).toISOString();
            db.prepare(`INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at)
              VALUES (?, 'organizer', 1, ?)
              ON CONFLICT(user_id, role) DO UPDATE SET active = 1, expires_at = excluded.expires_at`)
              .run(organizerId, expiresAt);
            // A renewal still waiting for the old end date moves with it, or it would stop there as no longer
            // authorized. It never moves earlier: the organizer agreed to pay at the end of their paid time.
            if (current?.active === 1 && Date.parse(current.expires_at) > now() && expiresAt > current.expires_at) {
              db.prepare('UPDATE organizer_auto_renewals SET due_at = ? WHERE user_id = ? AND due_at = ?')
                .run(expiresAt, organizerId, current.expires_at);
            }
            const ts = new Date(now()).toISOString();
            db.prepare("INSERT OR IGNORE INTO organizer_club_profiles (owner_id, name, description, entry_fee_cents, created_at, updated_at) VALUES (?, ?, '', 0, ?, ?)")
              .run(organizerId, user.nick || `Organizer ${organizerId}`, ts, ts);
            tenantSubdomains?.ensureClubSlug?.(organizerId, user.nick || '');
            activeAfter = true;
          } else if (action === 'suspend') {
            expiresAt = current?.expires_at || new Date(now()).toISOString();
            db.prepare(`INSERT INTO organizer_billing_memberships (user_id, role, active, expires_at)
              VALUES (?, 'organizer', 0, ?)
              ON CONFLICT(user_id, role) DO UPDATE SET active = 0`)
              .run(organizerId, expiresAt);
            db.prepare('DELETE FROM organizer_auto_renewals WHERE user_id = ?').run(organizerId);
            activeAfter = false;
          } else if (action === 'disable_autorenew') {
            db.prepare('DELETE FROM organizer_auto_renewals WHERE user_id = ?').run(organizerId);
            expiresAt = current?.expires_at || null;
            activeAfter = Boolean(current && current.active === 1 && Date.parse(current.expires_at) > now());
          }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_organizer_membership', JSON.stringify({ organizerId, action, days: daysRaw, expiresAt, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, organizerId, action, active: activeAfter, expiresAt });
        return true;
      }

      if (actionPath === 'club') {
        const reason = reqReason(body?.reason);
        const user = safeGet(db, 'SELECT id, nick, deleted_at FROM users WHERE id = ?', organizerId);
        if (!user || user.deleted_at) fail('Organizer user not found.', 404);

        const ts = new Date(now()).toISOString();
        const existing = safeGet(db, 'SELECT * FROM organizer_club_profiles WHERE owner_id = ?', organizerId);
        const nextName = body?.name !== undefined ? String(body.name).trim().slice(0, 80) : (existing?.name || user.nick || `Organizer ${organizerId}`);
        if (!nextName) fail('Club name cannot be empty.');
        const nextDesc = body?.description !== undefined ? String(body.description).trim().slice(0, 500) : (existing?.description || '');
        const nextFee = body?.entryFeeCents !== undefined ? Number(body.entryFeeCents) : Number(existing?.entry_fee_cents ?? 0);
        if (!Number.isSafeInteger(nextFee) || nextFee < 0 || nextFee > 100_000 || (nextFee !== 0 && nextFee % 25 !== 0)) {
          fail('Entry fee must be 0 or USD cents in $0.25 increments up to $1,000.');
        }

        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        let slugResult = null;
        try {
          db.prepare(`INSERT INTO organizer_club_profiles (owner_id, name, description, entry_fee_cents, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT(owner_id) DO UPDATE SET name = excluded.name, description = excluded.description, entry_fee_cents = excluded.entry_fee_cents, updated_at = excluded.updated_at`)
            .run(organizerId, nextName, nextDesc, nextFee, existing?.created_at || ts, ts);

          if (body?.chipUnit !== undefined || body?.chipUnitNote !== undefined) {
            const curChip = safeGet(db, 'SELECT chip_unit, chip_unit_note FROM organizer_club_chip_settings WHERE owner_id = ?', organizerId);
            const chipUnit = body?.chipUnit !== undefined ? String(body.chipUnit).trim().toUpperCase().slice(0, 12) : (curChip?.chip_unit || 'PTS');
            if (!/^[A-Z0-9$€£.-]{1,12}$/.test(chipUnit)) fail('Chip unit must be 1-12 uppercase alphanumeric/currency characters.');
            const chipNote = body?.chipUnitNote !== undefined ? String(body.chipUnitNote).trim().slice(0, 200) : (curChip?.chip_unit_note || '');
            db.prepare(`INSERT INTO organizer_club_chip_settings (owner_id, chip_unit, chip_unit_note, updated_at)
              VALUES (?, ?, ?, ?)
              ON CONFLICT(owner_id) DO UPDATE SET chip_unit = excluded.chip_unit, chip_unit_note = excluded.chip_unit_note, updated_at = excluded.updated_at`)
              .run(organizerId, chipUnit, chipNote, ts);
          }

          if (body?.slug !== undefined && String(body.slug).trim()) {
            if (!tenantSubdomains?.setClubSlug) fail('Subdomain service unavailable.', 503);
            db.prepare('UPDATE organizer_club_slugs SET last_renamed_at = NULL WHERE owner_id = ?').run(organizerId);
            slugResult = tenantSubdomains.setClubSlug({ ownerId: organizerId, actorId: organizerId, slug: String(body.slug).trim() });
          }

          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_organizer_club_update', JSON.stringify({ organizerId, name: nextName, entryFeeCents: nextFee, slug: slugResult?.slug || null, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, organizer: summarizeOrganizer(organizerId) });
        return true;
      }

      if (actionPath?.startsWith('members/') && memberUserId) {
        const decision = body?.decision;
        if (!['approve', 'reject', 'remove'].includes(decision)) fail('Decision must be approve, reject, or remove.');
        const reason = reqReason(body?.reason);
        const memberUser = safeGet(db, 'SELECT id FROM users WHERE id = ? AND deleted_at IS NULL', memberUserId);
        if (!memberUser) fail('Member account not found.', 404);
        if (memberUserId === organizerId) fail('Cannot modify owner membership status.', 409);

        const ts = new Date(now()).toISOString();
        const ownTx = !db.isTransaction;
        if (ownTx) db.exec('BEGIN IMMEDIATE');
        try {
          if (decision === 'remove') {
            db.prepare('DELETE FROM organizer_club_members WHERE organizer_id = ? AND user_id = ?').run(organizerId, memberUserId);
          } else {
            const status = decision === 'approve' ? 'approved' : 'rejected';
            db.prepare(`INSERT INTO organizer_club_members (organizer_id, user_id, status, message, created_at, updated_at)
              VALUES (?, ?, ?, '', ?, ?)
              ON CONFLICT(organizer_id, user_id) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at`)
              .run(organizerId, memberUserId, status, ts, ts);
          }
          db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
            .run(actor.login, 'admin_organizer_member_decision', JSON.stringify({ organizerId, memberUserId, decision, reason }));
          if (ownTx) db.exec('COMMIT');
        } catch (err) {
          if (ownTx) db.exec('ROLLBACK');
          throw err;
        }
        json(res, 200, { ok: true, organizerId, memberUserId, decision });
        return true;
      }

      if (actionPath === 'sunday-crown') {
        const enabled = Boolean(body?.enabled);
        const reason = reqReason(body?.reason);
        const firstSunday = typeof body?.firstSunday === 'string' && body.firstSunday.trim()
          ? body.firstSunday.trim()
          : defaultNextSundayUtc(now());
        if (!safeGet(db, 'SELECT 1 FROM organizer_club_slugs WHERE owner_id = ?', organizerId)) {
          fail('Organizer needs a club subdomain slug before enabling Sunday Crown.', 409);
        }

        const existing = safeGet(db, 'SELECT * FROM sunday_crown_series WHERE owner_id = ?', organizerId);
        if (enabled) {
          if (!existing) {
            if (enableSundayCrown) enableSundayCrown(db, organizerId, firstSunday, now());
            else db.prepare('INSERT INTO sunday_crown_series (owner_id, first_sunday, enabled) VALUES (?, ?, 1)').run(organizerId, firstSunday);
          } else {
            db.prepare('UPDATE sunday_crown_series SET enabled = 1, first_sunday = ? WHERE owner_id = ?').run(firstSunday, organizerId);
            if (body?.publishNow !== false && publishSundayCrowns) publishSundayCrowns(db, now());
          }
        } else {
          db.prepare('UPDATE sunday_crown_series SET enabled = 0 WHERE owner_id = ?').run(organizerId);
        }
        if (body?.publishNow && publishSundayCrowns) publishSundayCrowns(db, now());

        db.prepare('INSERT INTO audit_log (actor, action, detail) VALUES (?, ?, ?)')
          .run(actor.login, 'admin_organizer_sunday_crown', JSON.stringify({ organizerId, enabled, firstSunday, publishNow: Boolean(body?.publishNow), reason }));

        const series = safeGet(db, 'SELECT * FROM sunday_crown_series WHERE owner_id = ?', organizerId);
        json(res, 200, { ok: true, series });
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
