// SPDX-License-Identifier: AGPL-3.0-only
import { membershipSource } from './owner-waiver.js';
import { crownChampions, crownLeaderboard, publicSundayCrowns } from './sunday-crown.js';
import { ensureOrganizerBadge } from './organizer-chip-badges.js';
import { cashRakeConfig } from './cash-rake.js';
import { CASINO_MARKETPLACE_PLUGIN_IDS, casinoMarketplacePlugin } from './casino-marketplace-plugins.js';

export const DEFAULT_TENANT_DOMAIN = (process.env.OPENPLAYERS_TENANT_DOMAIN || 'openplayers.live').trim().toLowerCase();
export const DEFAULT_SLUG_RENAME_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;

export const RESERVED_SUBDOMAINS = new Set([
  'www', 'api', 'admin', 'app', 'mail', 'smtp', 'imap', 'pop', 'ftp', 'dns', 'ns1', 'ns2',
  'creator', 'creators', 'contributor', 'contributors', 'organizer', 'organizers', 'organiser', 'organisers',
  'club', 'clubs', 'casino', 'casinos', 'marketplace', 'market', 'shop', 'store',
  'support', 'help', 'billing', 'pay', 'nervix', 'nervixpay', 'auth', 'login', 'signup', 'register',
  'account', 'profile', 'cashier', 'wallet', 'status', 'health', 'healthz', 'docs', 'blog',
  'cdn', 'static', 'assets', 'media', 'img', 'ws', 'wss', 'socket',
  'staging', 'stage', 'preview', 'dev', 'test', 'demo', 'sandbox', 'local', 'localhost', 'root',
]);

const SLUG_RE = /^[a-z0-9](?:[a-z0-9-]{1,30}[a-z0-9])$/;

export function normalizeSlug(raw) {
  return String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/-{2,}/g, '-')
    .slice(0, 32)
    .replace(/-+$/g, '');
}

export function validateClubSlug(raw) {
  const slug = String(raw || '').trim().toLowerCase();
  if (!SLUG_RE.test(slug) || slug.includes('--')) {
    return { ok: false, error: 'Website name must be 3–32 lowercase letters, numbers, or single hyphens.' };
  }
  if (RESERVED_SUBDOMAINS.has(slug)) {
    return { ok: false, error: `"${slug}" is reserved by OpenPlayers. Choose another club website name.` };
  }
  return { ok: true, slug };
}

/**
 * Check if a Host header (or Origin hostname) belongs to a valid tenant subdomain
 * under `baseDomain` (e.g. `creator.openplayers.live` or `redclub.openplayers.live`).
 */
export function parseTenantHost(rawHost, baseDomain = DEFAULT_TENANT_DOMAIN) {
  const cleanHost = String(rawHost || '').trim().toLowerCase().replace(/:\d+$/, '');
  const domain = String(baseDomain || DEFAULT_TENANT_DOMAIN).trim().toLowerCase();
  if (!cleanHost || cleanHost === domain || cleanHost === `www.${domain}`) {
    return { kind: 'hub', subdomain: null, host: cleanHost, baseDomain: domain };
  }
  const suffix = `.${domain}`;
  if (!cleanHost.endsWith(suffix)) {
    return { kind: 'hub', subdomain: null, host: cleanHost, baseDomain: domain };
  }
  const sub = cleanHost.slice(0, -suffix.length);
  if (!sub || sub.includes('.')) {
    return { kind: 'invalid', subdomain: sub || null, host: cleanHost, baseDomain: domain };
  }
  if (sub === 'creator' || sub === 'creators') {
    return { kind: 'creator', subdomain: sub, host: cleanHost, baseDomain: domain };
  }
  const valid = validateClubSlug(sub);
  if (!valid.ok) {
    return { kind: 'invalid', subdomain: sub, host: cleanHost, baseDomain: domain };
  }
  return { kind: 'casino', subdomain: valid.slug, host: cleanHost, baseDomain: domain };
}

export function isAllowedTenantHost(rawHost, baseDomain = DEFAULT_TENANT_DOMAIN) {
  const parsed = parseTenantHost(rawHost, baseDomain);
  return parsed.kind === 'creator' || parsed.kind === 'casino';
}

// A site-wide setting as db.js getSetting reads it, but from the database this module was given.
function siteSetting(db, key, fallback) {
  try {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? JSON.parse(row.value) : fallback;
  } catch { return fallback; }
}

export function createTenantSubdomains({
  db,
  playerSales = true,
  paidEntry = true,
  now = Date.now,
  baseDomain = DEFAULT_TENANT_DOMAIN,
  renameCooldownMs = DEFAULT_SLUG_RENAME_COOLDOWN_MS,
  // The rake a running table charges ({ rakePercent, rakeCap }), or null when it is not running.
  liveTableRake = () => null,
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_public_plugins (
      owner_id INTEGER NOT NULL,
      product_id TEXT NOT NULL,
      access_key TEXT NOT NULL,
      PRIMARY KEY(owner_id, product_id)
    );
    CREATE TABLE IF NOT EXISTS organizer_club_slugs (
      owner_id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL,
      last_renamed_at TEXT
    );
    CREATE TABLE IF NOT EXISTS organizer_club_slug_aliases (
      slug TEXT PRIMARY KEY,
      owner_id INTEGER NOT NULL,
      target_slug TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_organizer_club_slug_aliases_owner ON organizer_club_slug_aliases(owner_id);
  `);

  const slugCols = db.prepare('PRAGMA table_info(organizer_club_slugs)').all().map((c) => c.name);
  if (!slugCols.includes('last_renamed_at')) {
    db.exec('ALTER TABLE organizer_club_slugs ADD COLUMN last_renamed_at TEXT');
  }

  const stamp = () => new Date(now()).toISOString();
  const findByOwner = (ownerId) => db.prepare('SELECT owner_id, slug, updated_at, last_renamed_at FROM organizer_club_slugs WHERE owner_id=?').get(ownerId);
  const findBySlug = (slug) => db.prepare('SELECT owner_id, slug, updated_at, last_renamed_at FROM organizer_club_slugs WHERE slug=?').get(slug);
  const findAliasBySlug = (slug) => db.prepare('SELECT slug, owner_id, target_slug, created_at FROM organizer_club_slug_aliases WHERE slug=?').get(slug);

  function defaultBaseSlug(ownerId, clubName) {
    let base = normalizeSlug(clubName);
    if (base.length < 3 || RESERVED_SUBDOMAINS.has(base)) {
      base = `club-${ownerId}`;
    }
    return base.slice(0, 26);
  }

  function ensureClubSlug(ownerId, clubName = '') {
    const id = Math.trunc(Number(ownerId));
    if (!Number.isSafeInteger(id) || id < 1) return null;
    const existing = findByOwner(id);
    if (existing) return existing.slug;

    let resolvedName = clubName;
    if (!resolvedName) {
      try { resolvedName = db.prepare('SELECT name FROM organizer_club_profiles WHERE owner_id=?').get(id)?.name || ''; } catch { /* ignore */ }
      if (!resolvedName) {
        try { resolvedName = db.prepare('SELECT nick FROM users WHERE id=?').get(id)?.nick || ''; } catch { /* ignore */ }
      }
    }

    const base = defaultBaseSlug(id, resolvedName);
    const ts = stamp();
    const insert = db.prepare('INSERT OR IGNORE INTO organizer_club_slugs(owner_id, slug, updated_at) VALUES (?, ?, ?)');
    for (let attempt = 0; attempt < 100; attempt++) {
      const candidate = attempt === 0 ? base : `${base}-${attempt + 1}`.slice(0, 32);
      if (RESERVED_SUBDOMAINS.has(candidate) || findAliasBySlug(candidate)) continue;
      const res = insert.run(id, candidate, ts);
      if (res.changes > 0) return candidate;
      const raced = findByOwner(id);
      if (raced) return raced.slug;
    }
    const fallback = `club-${id}`;
    insert.run(id, fallback, ts);
    return findByOwner(id)?.slug || fallback;
  }

  function nextRenameIso(lastRenamedAt) {
    if (!lastRenamedAt || renameCooldownMs <= 0) return null;
    const ms = Date.parse(lastRenamedAt);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms + renameCooldownMs).toISOString();
  }

  function marketPlugins(ownerId) {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='marketplace_paid_access'").get()) return [];
    const at = stamp();
    const productColumns = new Set(db.prepare('PRAGMA table_info(marketplace_products)').all().map((column) => column.name));
    const freeCasinoAccess = ['pricing', 'access_scope'].every((column) => productColumns.has(column))
      ? `status='available' AND pricing='free' AND access_scope='organizer' AND id IN (${CASINO_MARKETPLACE_PLUGIN_IDS.map(() => '?').join(',')})`
      : '0';
    return db.prepare(`WITH grants AS (
      SELECT product_id, 'manual:' || updated_at AS access_key, 0 AS is_paid
      FROM marketplace_entitlements
      WHERE user_id=? AND status='active' AND (expires_at IS NULL OR julianday(expires_at)>julianday(?))
      UNION ALL
      SELECT a.product_id, 'order:' || a.order_id, 1 AS is_paid
      FROM marketplace_paid_access a JOIN marketplace_orders o ON o.id=a.order_id
      WHERE a.user_id=? AND a.status='active' AND o.status='paid'
        AND julianday(a.starts_at)<=julianday(?) AND (a.expires_at IS NULL OR julianday(a.expires_at)>julianday(?))
      UNION ALL
      SELECT id, 'free:v1', 0 AS is_paid
      FROM marketplace_products
      WHERE ${freeCasinoAccess}
    )
    SELECT p.id, p.slug, p.name, p.summary, p.category,
      COALESCE(MIN(CASE WHEN g.is_paid=1 THEN g.access_key END), MIN(g.access_key)) AS accessKey,
      MAX(CASE WHEN v.access_key=g.access_key THEN 1 ELSE 0 END) AS visible
    FROM marketplace_products p JOIN grants g ON g.product_id=p.id
    LEFT JOIN organizer_public_plugins v ON v.owner_id=? AND v.product_id=p.id
    GROUP BY p.id HAVING p.status='available' OR MAX(g.is_paid)=1 ORDER BY p.name, p.id`).all(ownerId, at, ownerId, at, at, ...(freeCasinoAccess === '0' ? [] : CASINO_MARKETPLACE_PLUGIN_IDS), ownerId)
      .map((product) => {
        const plugin = casinoMarketplacePlugin(product.id);
        return plugin ? { ...product, creator: plugin.creator, play_path: plugin.play_path } : product;
      });
  }

  function setPluginVisibility(ownerId, productId, visible) {
    const active = db.prepare(`SELECT 1 FROM ${membershipSource(db)} WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)`).get(ownerId, stamp());
    if (!active) throw Object.assign(new Error('Active Organizer membership required.'), { status: 403 });
    if (typeof visible !== 'boolean' || typeof productId !== 'string') throw Object.assign(new Error('Invalid plugin selection.'), { status: 400 });
    if (visible) {
      const plugin = marketPlugins(ownerId).find(p => p.id === productId);
      if (!plugin) throw Object.assign(new Error('An active Marketplace plugin is required.'), { status: 403 });
      db.prepare('INSERT OR REPLACE INTO organizer_public_plugins(owner_id,product_id,access_key) VALUES(?,?,?)').run(ownerId, productId, plugin.accessKey);
    } else {
      db.prepare('DELETE FROM organizer_public_plugins WHERE owner_id=? AND product_id=?').run(ownerId, productId);
    }
    return { visible };
  }

  function setClubSlug({ ownerId, actorId, slug }) {
    const id = Math.trunc(Number(ownerId));
    const actor = Math.trunc(Number(actorId));
    if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error('Invalid ownerId.'), { status: 400 });
    if (actor !== id) throw Object.assign(new Error('Only the club owner can change the casino website URL.'), { status: 403 });
    const membership = db.prepare(`SELECT 1 FROM ${membershipSource(db)} WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)`).get(id, stamp());
    if (!membership) throw Object.assign(new Error('Active Organizer membership required to configure your casino website.'), { status: 403 });
    const check = validateClubSlug(slug);
    if (!check.ok) throw Object.assign(new Error(check.error), { status: 400 });
    const taken = findBySlug(check.slug);
    if (taken && taken.owner_id !== id) {
      throw Object.assign(new Error(`"${check.slug}.${baseDomain}" is already taken by another club.`), { status: 409 });
    }
    const aliasTaken = findAliasBySlug(check.slug);
    if (aliasTaken && aliasTaken.owner_id !== id) {
      throw Object.assign(
        new Error(`"${check.slug}.${baseDomain}" belongs to another club's retired address and cannot be claimed.`),
        { status: 409, code: 'SLUG_RESERVED_BY_OTHER_CLUB' },
      );
    }

    const existing = findByOwner(id);
    if (existing && existing.slug === check.slug) {
      return {
        ownerId: id,
        slug: check.slug,
        url: `https://${check.slug}.${baseDomain}`,
        previewPath: `/c/${check.slug}`,
        nextRenameAt: nextRenameIso(existing.last_renamed_at),
      };
    }

    const nowMs = Number(now());
    if (existing && existing.last_renamed_at && renameCooldownMs > 0) {
      const lastMs = Date.parse(existing.last_renamed_at);
      if (Number.isFinite(lastMs) && nowMs - lastMs < renameCooldownMs) {
        const nextRenameAt = new Date(lastMs + renameCooldownMs).toISOString();
        throw Object.assign(
          new Error(`Club website address can only be changed once every 7 days. Next change available on ${nextRenameAt.slice(0, 10)}.`),
          { status: 429, code: 'SLUG_RENAME_COOLDOWN', nextRenameAt },
        );
      }
    }

    const ts = new Date(nowMs).toISOString();
    db.exec('SAVEPOINT set_club_slug');
    try {
      if (existing) {
        db.prepare('UPDATE organizer_club_slugs SET slug=?, updated_at=?, last_renamed_at=? WHERE owner_id=?')
          .run(check.slug, ts, ts, id);
        db.prepare('DELETE FROM organizer_club_slug_aliases WHERE slug=? AND owner_id=?').run(check.slug, id);
        db.prepare(`
          INSERT INTO organizer_club_slug_aliases(slug, owner_id, target_slug, created_at)
          VALUES (?, ?, ?, ?)
          ON CONFLICT(slug) DO UPDATE SET target_slug=excluded.target_slug, created_at=excluded.created_at
        `).run(existing.slug, id, check.slug, ts);
        db.prepare('UPDATE organizer_club_slug_aliases SET target_slug=? WHERE owner_id=?').run(check.slug, id);
      } else {
        db.prepare('INSERT INTO organizer_club_slugs(owner_id, slug, updated_at, last_renamed_at) VALUES (?, ?, ?, ?)')
          .run(id, check.slug, ts, ts);
      }
      db.exec('RELEASE SAVEPOINT set_club_slug');
    } catch (err) {
      db.exec('ROLLBACK TO SAVEPOINT set_club_slug');
      db.exec('RELEASE SAVEPOINT set_club_slug');
      throw err;
    }

    return {
      ownerId: id,
      slug: check.slug,
      url: `https://${check.slug}.${baseDomain}`,
      previewPath: `/c/${check.slug}`,
      nextRenameAt: nextRenameIso(ts),
    };
  }

  function resolveSlugRedirect(rawSlug) {
    const check = validateClubSlug(rawSlug);
    if (!check.ok) return null;
    if (findBySlug(check.slug)) return null;
    const alias = findAliasBySlug(check.slug);
    if (!alias) return null;
    const ownerActive = db.prepare('SELECT 1 FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL').get(alias.owner_id);
    if (!ownerActive) return null;
    const current = findByOwner(alias.owner_id);
    const toSlug = current?.slug || alias.target_slug;
    if (!toSlug || toSlug === check.slug) return null;
    return {
      fromSlug: check.slug,
      toSlug,
      ownerId: alias.owner_id,
      url: `https://${toSlug}.${baseDomain}`,
      previewPath: `/c/${toSlug}`,
    };
  }

  const hasTable = (tableName) => {
    try {
      return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tableName));
    } catch { return false; }
  };

  /** The organizer's paid or free-week membership while it runs; without one the club's casino is paused. */
  const activeOrganizerMembership = (ownerId) => db.prepare(`SELECT expires_at FROM ${membershipSource(db)} WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)`).get(ownerId, stamp());

  /**
   * Name and address of a club's own link, for its page head and install manifest; null when no club owns it.
   * A paused casino keeps its name but stops publishing its saved description, as its casino page does.
   */
  function describeClubSite(rawSlug) {
    const check = validateClubSlug(rawSlug);
    if (!check.ok) return null;
    const row = findBySlug(check.slug);
    if (!row) return null;
    const owner = db.prepare('SELECT nick FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL').get(row.owner_id);
    if (!owner) return null;
    const profile = hasTable('organizer_club_profiles')
      ? db.prepare('SELECT name, description FROM organizer_club_profiles WHERE owner_id=?').get(row.owner_id)
      : null;
    return {
      slug: row.slug,
      name: profile?.name || `${owner.nick} Club`,
      description: activeOrganizerMembership(row.owner_id) ? profile?.description || '' : '',
      ownerNick: owner.nick,
      url: `https://${row.slug}.${baseDomain}`,
    };
  }

  function resolveCasinoBySlug(rawSlug, { viewerId = null } = {}) {
    const check = validateClubSlug(rawSlug);
    if (!check.ok) return null;
    let row = findBySlug(check.slug);
    let redirectedFrom = null;
    if (!row) {
      const redirect = resolveSlugRedirect(check.slug);
      if (!redirect) return null;
      row = findBySlug(redirect.toSlug);
      if (!row) return null;
      redirectedFrom = redirect.fromSlug;
    }
    const ownerId = row.owner_id;
    const user = db.prepare('SELECT id, nick, avatar, country FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL').get(ownerId);
    if (!user) return null;
    const membership = activeOrganizerMembership(ownerId);
    const profile = (() => {
      try { return db.prepare('SELECT name, description, entry_fee_cents FROM organizer_club_profiles WHERE owner_id=?').get(ownerId); } catch { return null; }
    })();
    const clubName = profile?.name || `${user.nick} Club`;
    const active = Boolean(membership);
    const badge = (() => {
      try { return ensureOrganizerBadge(db, ownerId, clubName); } catch { return null; }
    })();

    if (!active) {
      return {
        kind: 'casino',
        active: false,
        ownerId,
        slug: row.slug,
        ...(redirectedFrom ? { redirectedFrom } : {}),
        url: `https://${row.slug}.${baseDomain}`,
        previewPath: `/c/${row.slug}`,
        name: clubName,
        ownerNick: user.nick,
        ownerAvatar: user.avatar || '',
        country: user.country || '',
        badge,
        message: 'This casino website is currently paused until the organizer renews their monthly subscription.',
      };
    }

    const chipSettings = (() => {
      try { return db.prepare('SELECT chip_unit, chip_unit_note FROM organizer_club_chip_settings WHERE owner_id=?').get(ownerId); } catch { return null; }
    })();
    const liveTables = (() => {
      try {
        const columns = new Set(db.prepare('PRAGMA table_info(tables)').all().map((col) => col.name));
        const economy = columns.has('chip_economy') ? 'COALESCE(chip_economy,0)' : '0';
        const enabled = columns.has('enabled') ? ' AND COALESCE(enabled,1)=1' : '';
        const sql = `SELECT id, name, game, sb, bb, min_buyin, max_buyin, seats, rake_percent, rake_cap, ${economy} AS chip_economy FROM tables WHERE owner_id=? AND private=1 AND COALESCE(play_money,0)=0${enabled} ORDER BY id DESC LIMIT 50`;
        const setting = (key, fallback) => siteSetting(db, key, fallback);
        // Show the rake the table engine takes. A running table keeps the rake it started with; any
        // other cash table without its own terms will pay the current site rake. Spin & Go tables
        // keep their stored entry rake.
        return db.prepare(sql).all(ownerId).map(({ chip_economy, ...table }) => {
          if (table.game === 'spingold') return table;
          const { rakePercent, rakeCap } = liveTableRake(table.id)
            ?? cashRakeConfig({ ...table, private: 1, owner_id: ownerId, chip_economy, play_money: 0 }, setting);
          return { ...table, rake_percent: rakePercent, rake_cap: rakeCap };
        });
      } catch { return []; }
    })();
    const liveTournaments = (() => {
      try {
        return db.prepare("SELECT id, name, mode, buyin, fee, starting_stack, status, start_at, entrants FROM tournaments WHERE owner_id=? AND private=1 AND enabled=1 AND COALESCE(play_money,0)=0 AND status IN ('registering','running','late_reg','upcoming') ORDER BY start_at ASC LIMIT 50").all(ownerId);
      } catch { return []; }
    })();
    liveTournaments.push(...publicSundayCrowns(db, ownerId));
    liveTournaments.sort((a,b) => Date.parse(a.start_at) - Date.parse(b.start_at));
    const plugins = marketPlugins(ownerId).filter(p => p.visible)
      .map(({ visible, accessKey, ...plugin }) => plugin);
    const memberCount = (() => {
      try {
        return db.prepare("SELECT COUNT(*) n FROM organizer_club_members WHERE organizer_id=? AND status='approved' AND user_id<>?").get(ownerId, ownerId)?.n || 0;
      } catch { return 0; }
    })();
    const reputation = (() => {
      try {
        const r = db.prepare(`SELECT COUNT(*) votes, ROUND(AVG(v.stars),2) stars FROM organizer_club_votes v
          JOIN organizer_club_members m USING(organizer_id,user_id) JOIN users u ON u.id=v.user_id
          WHERE v.organizer_id=? AND m.status='approved' AND u.banned=0 AND u.deleted_at IS NULL`).get(ownerId);
        return { votes: r?.votes || 0, stars: r?.stars ?? null };
      } catch { return { votes: 0, stars: null }; }
    })();
    const tiers = (() => {
      try {
        return db.prepare(`SELECT id, slug, name, description, period, price_cents, included_club_chips, includes_world_salon
          FROM club_subscription_tiers WHERE organizer_id=? AND active=1 ORDER BY price_cents ASC, name ASC`).all(ownerId)
          .map((t) => ({ ...t, included_club_chips: playerSales ? t.included_club_chips : 0, includes_world_salon: Boolean(t.includes_world_salon) }));
      } catch { return []; }
    })();
    const membershipStatus = (() => {
      const vId = Math.trunc(Number(viewerId));
      if (!Number.isSafeInteger(vId) || vId < 1) return null;
      if (vId === ownerId) return 'owner';
      try {
        return db.prepare('SELECT status FROM organizer_club_members WHERE organizer_id=? AND user_id=?').get(ownerId, vId)?.status || null;
      } catch { return null; }
    })();

    return {
      kind: 'casino',
      active: true,
      ownerId,
      slug: row.slug,
      ...(redirectedFrom ? { redirectedFrom } : {}),
      url: `https://${row.slug}.${baseDomain}`,
      previewPath: `/c/${row.slug}`,
      name: clubName,
      description: profile?.description || '',
      entryFeeCents: paidEntry ? profile?.entry_fee_cents ?? 0 : 0,
      chipUnit: chipSettings?.chip_unit || 'PTS',
      chipUnitNote: chipSettings?.chip_unit_note || '',
      badge,
      reputation,
      membershipStatus,
      tiers,
      plugins,
      ownerNick: user.nick,
      ownerAvatar: user.avatar || '',
      country: user.country || '',
      memberCount,
      liveTables,
      liveTournaments,
      crownChampions: crownChampions(db, ownerId),
      crownBoard: crownLeaderboard(db, ownerId),
      expiresAt: membership.expires_at,
    };
  }

  function listCreators({ limit = 50, offset = 0 } = {}) {
    try {
      const publishers = db.prepare(`
        SELECT p.id, p.owner_user_id ownerId, p.display_name name, p.kind, p.status, u.nick, u.avatar, u.country
        FROM marketplace_publishers p
        JOIN users u ON u.id = p.owner_user_id
        WHERE p.status = 'approved' AND u.banned = 0 AND u.deleted_at IS NULL
        ORDER BY p.display_name ASC, p.id ASC
        LIMIT ? OFFSET ?
      `).all(limit, offset);
      const hasSubmissions = hasTable('contributor_submissions');
      return publishers.map((pub) => {
        const products = (() => {
          try {
            if (hasSubmissions) {
              return db.prepare(`
                SELECT DISTINCT mp.id, mp.id slug, mp.name, mp.category, mp.summary, mp.status
                FROM marketplace_products mp
                WHERE mp.status = 'available' AND (
                  EXISTS (SELECT 1 FROM marketplace_commerce_offers o WHERE o.product_id = mp.id AND o.publisher_id = ?)
                  OR EXISTS (SELECT 1 FROM contributor_submissions s WHERE 'contrib-' || s.plugin_id = mp.id AND s.publisher_id = ? AND s.status = 'published')
                )
                ORDER BY mp.name ASC LIMIT 20
              `).all(pub.id, pub.id);
            }
            return db.prepare(`
              SELECT mp.id, mp.id slug, mp.name, mp.category, mp.summary, mp.status
              FROM marketplace_commerce_offers o
              JOIN marketplace_products mp ON mp.id = o.product_id
              WHERE o.publisher_id = ? AND mp.status = 'available'
              ORDER BY mp.name ASC LIMIT 20
            `).all(pub.id);
          } catch { return []; }
        })();
        const handle = normalizeSlug(pub.name || pub.nick) || String(pub.ownerId);
        return {
          id: pub.id,
          ownerId: pub.ownerId,
          name: pub.name,
          slug: handle,
          bio: pub.kind === 'company' ? 'Verified OpenPlayers studio' : 'Verified OpenPlayers creator',
          status: pub.status,
          nick: pub.nick,
          avatar: pub.avatar || '',
          country: pub.country || '',
          studioUrl: `https://creator.${baseDomain}/@${handle}`,
          pluginCount: products.length,
          plugins: products,
        };
      });
    } catch {
      return [];
    }
  }

  return {
    baseDomain,
    ensureClubSlug,
    setClubSlug,
    resolveSlugRedirect,
    marketPlugins,
    setPluginVisibility,
    resolveCasinoBySlug,
    describeClubSite,
    listCreators,
  };
}
