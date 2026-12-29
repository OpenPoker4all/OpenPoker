import { randomUUID } from 'node:crypto';
import { publicUser } from './db.js';
import { hashPasswordAsync } from './password-work.js';
import { validClubEntryFee } from './club-entry-price.js';

const ROUTES = new Set(['/api/admin/organizers', '/api/admin/creators']);
const text = (v, max) => String(v ?? '').trim().slice(0, max);
const DEFAULT_ENTRY_FEE_CENTS = 0;
const MERCHANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Absent means a free Club; anything given must be a valid club fee, including 0 for free entry. */
const entryFee = (value) => {
  if (value === undefined || value === null || value === '') return DEFAULT_ENTRY_FEE_CENTS;
  const cents = Number(value);
  return validClubEntryFee(cents) ? cents : null;
};

export function createAdminProvisioningRoute({ db, json, requireAdmin, readBody, tenantSubdomains }) {
  return async function handle(req, res, url) {
    if (!ROUTES.has(url.pathname)) return false;
    if (!requireAdmin(req, res)) return true;
    if (req.method !== 'POST') { json(res, 405, { error: 'method not allowed' }); return true; }
    const body = await readBody(req);
    const login = text(body.login, 64), nick = text(body.nick || body.displayName, 80), password = String(body.password || '');
    if (!/^[A-Za-z0-9_.-]{3,64}$/.test(login) || !nick || password.length < 6) { json(res, 400, { error: 'login, display name and password are required' }); return true; }
    const organizer = url.pathname.endsWith('/organizers');
    const feeCents = organizer ? entryFee(body.entryFeeCents) : null;
    if (organizer && feeCents === null) { json(res, 400, { error: 'Set a free entry or use $0.25 increments up to $1000.' }); return true; }
    // The publisher profile is immutable once created, so its merchant ID must be right at creation.
    const merchantId = organizer ? '' : text(body.nervixpayMerchantId, 120);
    if (!organizer && !MERCHANT_ID.test(merchantId)) { json(res, 400, { error: 'A valid NervixPay merchant ID is required for a creator.' }); return true; }
    const hashed = await hashPasswordAsync(password);
    // The role may have been taken away while the body arrived or the password was hashed.
    const actor = requireAdmin(req, res); if (!actor) return true;
    if (db.prepare('SELECT 1 FROM users WHERE login=?').get(login)) { json(res, 409, { error: 'login already exists' }); return true; }
    const now = new Date().toISOString();
    db.exec('BEGIN IMMEDIATE');
    try {
      const user = db.prepare('INSERT INTO users (login,nick,password,email,balance,tickets) VALUES (?,?,?,?,0,5) RETURNING *')
        .get(login, nick, hashed, text(body.email, 120));
      let casino = null;
      if (organizer) {
        db.prepare("INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?, 'organizer', 1, ?)").run(user.id, '2099-12-31T23:59:59.999Z');
        db.prepare('INSERT INTO organizer_club_profiles(owner_id,name,description,entry_fee_cents,created_at,updated_at) VALUES(?,?,?,?,?,?)')
          .run(user.id, nick, text(body.description, 1000), feeCents, now, now);
        const slug = tenantSubdomains?.ensureClubSlug(user.id, nick);
        if (slug) casino = { slug, url: `https://${slug}.${tenantSubdomains.baseDomain}`, previewPath: `/c/${slug}` };
      } else {
        const id = randomUUID();
        db.prepare("INSERT INTO marketplace_publishers(id,owner_user_id,display_name,kind,nervixpay_merchant_id,status,created_at,updated_at) VALUES(?,?,?,?,?,'approved',?,?)")
          .run(id, user.id, nick, body.kind === 'company' ? 'company' : 'individual', merchantId, now, now);
        db.prepare('INSERT INTO organizer_billing_memberships(user_id,role,active,expires_at) VALUES(?, \'contributor\', 1, ?)').run(user.id, '2099-12-31T23:59:59.999Z');
      }
      db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)').run(actor.login, organizer ? 'admin_create_organizer' : 'admin_create_creator', `user ${user.id}`);
      db.exec('COMMIT');
      json(res, 201, { ok: true, user: publicUser(user), ...(casino ? { casino, marketplacePath: '/marketplace' } : {}) });
    } catch (error) { db.exec('ROLLBACK'); if (error.status) json(res, error.status, { error: error.message }); else throw error; }
    return true;
  };
}
