// SPDX-License-Identifier: AGPL-3.0-only

export const DEFAULT_TENANT_DOMAIN = (process.env.OPENPLAYERS_TENANT_DOMAIN || 'openplayers.live').trim().toLowerCase();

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

export function createTenantSubdomains({ db, now = Date.now, baseDomain = DEFAULT_TENANT_DOMAIN }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_club_slugs (
      owner_id INTEGER PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL
    );
  `);

  const stamp = () => new Date(now()).toISOString();
  const findByOwner = (ownerId) => db.prepare('SELECT owner_id, slug, updated_at FROM organizer_club_slugs WHERE owner_id=?').get(ownerId);
  const findBySlug = (slug) => db.prepare('SELECT owner_id, slug, updated_at FROM organizer_club_slugs WHERE slug=?').get(slug);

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
      if (RESERVED_SUBDOMAINS.has(candidate)) continue;
      const res = insert.run(id, candidate, ts);
      if (res.changes > 0) return candidate;
      const raced = findByOwner(id);
      if (raced) return raced.slug;
    }
    const fallback = `club-${id}`;
    insert.run(id, fallback, ts);
    return findByOwner(id)?.slug || fallback;
  }

  function setClubSlug({ ownerId, actorId, slug }) {
    const id = Math.trunc(Number(ownerId));
    const actor = Math.trunc(Number(actorId));
    if (!Number.isSafeInteger(id) || id < 1) throw Object.assign(new Error('Invalid ownerId.'), { status: 400 });
    if (actor !== id) throw Object.assign(new Error('Only the club owner can change the casino website URL.'), { status: 403 });
    const membership = db.prepare("SELECT 1 FROM organizer_billing_memberships WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)").get(id, stamp());
    if (!membership) throw Object.assign(new Error('Active Organizer membership required to configure your casino website.'), { status: 403 });
    const check = validateClubSlug(slug);
    if (!check.ok) throw Object.assign(new Error(check.error), { status: 400 });
    const taken = findBySlug(check.slug);
    if (taken && taken.owner_id !== id) {
      throw Object.assign(new Error(`"${check.slug}.${baseDomain}" is already taken by another club.`), { status: 409 });
    }
    db.prepare(`
      INSERT INTO organizer_club_slugs(owner_id, slug, updated_at) VALUES (?, ?, ?)
      ON CONFLICT(owner_id) DO UPDATE SET slug=excluded.slug, updated_at=excluded.updated_at
    `).run(id, check.slug, stamp());
    return {
      ownerId: id,
      slug: check.slug,
      url: `https://${check.slug}.${baseDomain}`,
      previewPath: `/c/${check.slug}`,
    };
  }

  function resolveCasinoBySlug(rawSlug) {
    const check = validateClubSlug(rawSlug);
    if (!check.ok) return null;
    const row = findBySlug(check.slug);
    if (!row) return null;
    const ownerId = row.owner_id;
    const user = db.prepare('SELECT id, nick, avatar, country FROM users WHERE id=? AND banned=0 AND deleted_at IS NULL').get(ownerId);
    if (!user) return null;
    const membership = db.prepare("SELECT expires_at FROM organizer_billing_memberships WHERE user_id=? AND role='organizer' AND active=1 AND julianday(expires_at)>julianday(?)").get(ownerId, stamp());
    const profile = (() => {
      try { return db.prepare('SELECT name, description, entry_fee_cents FROM organizer_club_profiles WHERE owner_id=?').get(ownerId); } catch { return null; }
    })();
    const clubName = profile?.name || `${user.nick} Club`;
    const active = Boolean(membership);

    if (!active) {
      return {
        kind: 'casino',
        active: false,
        ownerId,
        slug: row.slug,
        url: `https://${row.slug}.${baseDomain}`,
        previewPath: `/c/${row.slug}`,
        name: clubName,
        ownerNick: user.nick,
        message: 'This casino website is currently paused until the organizer renews their monthly subscription.',
      };
    }

    const liveTables = (() => {
      try {
        return db.prepare('SELECT id, name, game, sb, bb, min_buyin, max_buyin, seats, rake_percent, rake_cap FROM tables WHERE owner_id=? AND private=1 AND COALESCE(play_money,0)=0 ORDER BY id DESC LIMIT 50').all(ownerId);
      } catch { return []; }
    })();
    const liveTournaments = (() => {
      try {
        return db.prepare("SELECT id, name, mode, buyin, fee, starting_stack, status, start_at, entrants FROM tournaments WHERE owner_id=? AND private=1 AND COALESCE(play_money,0)=0 AND status IN ('registering','running','late_reg','upcoming') ORDER BY start_at ASC LIMIT 50").all(ownerId);
      } catch { return []; }
    })();
    const memberCount = (() => {
      try {
        return db.prepare("SELECT COUNT(*) n FROM organizer_club_members WHERE organizer_id=? AND status='approved' AND user_id<>?").get(ownerId, ownerId)?.n || 0;
      } catch { return 0; }
    })();

    return {
      kind: 'casino',
      active: true,
      ownerId,
      slug: row.slug,
      url: `https://${row.slug}.${baseDomain}`,
      previewPath: `/c/${row.slug}`,
      name: clubName,
      description: profile?.description || '',
      entryFeeCents: profile?.entry_fee_cents ?? 100,
      ownerNick: user.nick,
      ownerAvatar: user.avatar || '',
      country: user.country || '',
      memberCount,
      liveTables,
      liveTournaments,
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
      return publishers.map((pub) => {
        const products = (() => {
          try {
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
    resolveCasinoBySlug,
    listCreators,
  };
}
