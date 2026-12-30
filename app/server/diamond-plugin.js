// SPDX-License-Identifier: AGPL-3.0-only
// The Diamond plug-in: an organizer adds it to their own club from the Marketplace, free of charge, and accepts
// the statement below at that moment. Without both, the club has no Diamonds for sale or buy-back.
import { CREATOR } from './casino-marketplace-plugins.js';

export const DIAMOND_PLUGIN_ID = 'diamond-plugin';
/**
 * DRAFT TEXT: a lawyer must approve it before Diamonds are switched on. Change the version with every change
 * of the text: each organizer is then asked again.
 */
export const DIAMOND_TERMS = Object.freeze({
  version: '2026-12-30-draft',
  text: 'I use the Diamond plug-in to sell Diamonds to my players and to buy them back in my own name. I set the prices, and I follow the laws that apply to me. OpenPlayers provides the software.',
});
/** Said wherever Diamonds are offered, until there is something to use them for. */
export const DIAMOND_USE_NOTICE = 'Diamonds have no use yet. They can’t enter tournaments or buy anything for now.';
export const DIAMOND_PLUGIN_PRODUCT = Object.freeze({
  id: DIAMOND_PLUGIN_ID, access_scope: 'organizer', slug: DIAMOND_PLUGIN_ID, name: 'Diamond plug-in', creator: CREATOR,
  summary: 'Sell Diamonds to your own players and buy them back, at prices you set.',
  description: `${DIAMOND_USE_NOTICE} You buy Diamonds with your own Cash Chips, keep them in stock and sell them to the players of your club for your Cash Chips. You are the seller and the buyer, and you choose both prices. The plug-in moves no money. You can remove it at any time: stock and balances stay.`,
  category: 'extensions', delivery: 'open_source_extension', status: 'available', pricing: 'free', price_cents: 0, currency: 'USD', featured: false,
  features: ['Your own stock and prices', 'You approve every sale', `Created by ${CREATOR}`],
});

const ADDED = 'added by the organizer', REMOVED = 'removed by the organizer';
const refuse = (message, code, status = 409) => { throw Object.assign(new Error(message), { status, code }); };

/** The access record is the Marketplace's own. `add` and `remove` run inside the caller's transaction. */
export function createDiamondPlugin({ db, now, terms = DIAMOND_TERMS }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_diamond_acceptances(organizer_id INTEGER NOT NULL,version TEXT NOT NULL,accepted_at TEXT NOT NULL,PRIMARY KEY(organizer_id,version));
    CREATE TRIGGER IF NOT EXISTS organizer_diamond_acceptances_no_update BEFORE UPDATE ON organizer_diamond_acceptances BEGIN SELECT RAISE(ABORT,'diamond acceptances are immutable'); END;
    CREATE TRIGGER IF NOT EXISTS organizer_diamond_acceptances_no_delete BEFORE DELETE ON organizer_diamond_acceptances BEGIN SELECT RAISE(ABORT,'diamond acceptances are immutable'); END;
  `);
  const access = organizerId => db.prepare('SELECT status,note,expires_at FROM marketplace_entitlements WHERE product_id=? AND user_id=?').get(DIAMOND_PLUGIN_ID, organizerId);
  const available = () => Boolean(db.prepare("SELECT 1 FROM marketplace_products WHERE id=? AND status='available'").get(DIAMOND_PLUGIN_ID));
  const active = organizerId => {
    const record = access(organizerId);
    return record?.status === 'active' && (!record.expires_at || Date.parse(record.expires_at) > Date.parse(now())) && available();
  };
  const accepted = organizerId => Boolean(db.prepare('SELECT 1 FROM organizer_diamond_acceptances WHERE organizer_id=? AND version=?').get(organizerId, terms.version));
  const audit = (login, action, organizerId) => db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES(?,?,?)').run(login, action, JSON.stringify({ organizerId, version: terms.version }));

  const requireAdded = organizerId => { if (!active(organizerId)) refuse('This club does not have the Diamond plug-in.', 'diamond_plugin_required'); };
  return {
    active,
    view: organizerId => ({ added: active(organizerId), terms: { ...terms, accepted: accepted(organizerId) } }),
    requireAdded,
    requireReady(organizerId) {
      requireAdded(organizerId);
      if (!accepted(organizerId)) refuse('The Diamond plug-in has a new statement. Accept it in your Organizer workspace first.', 'diamond_terms_required');
    },
    add(organizer, version) {
      if (version !== terms.version) refuse('The Diamond plug-in statement has changed. Read the new one first.', 'diamond_terms_changed');
      if (!available()) refuse('The Diamond plug-in is not available right now.', 'diamond_plugin_unavailable');
      const record = access(organizer.id);
      // Access that an administrator took away comes back only from an administrator.
      if (record?.status === 'revoked' && record.note !== REMOVED) refuse('An administrator turned the Diamond plug-in off for your club. Contact Support.', 'diamond_plugin_revoked', 403);
      db.prepare('INSERT OR IGNORE INTO organizer_diamond_acceptances VALUES(?,?,?)').run(organizer.id, version, now());
      if (active(organizer.id)) return;
      db.prepare(`INSERT INTO marketplace_entitlements(product_id,user_id,status,expires_at,note,created_at,updated_at) VALUES(?,?,'active',NULL,?,?,?)
        ON CONFLICT(product_id,user_id) DO UPDATE SET status='active',expires_at=NULL,note=excluded.note,updated_at=excluded.updated_at`).run(DIAMOND_PLUGIN_ID, organizer.id, ADDED, now(), now());
      audit(organizer.login, 'diamond_plugin_add', organizer.id);
    },
    remove(organizer) {
      if (access(organizer.id)?.status !== 'active') return;
      db.prepare("UPDATE marketplace_entitlements SET status='revoked',note=?,updated_at=? WHERE product_id=? AND user_id=?").run(REMOVED, now(), DIAMOND_PLUGIN_ID, organizer.id);
      audit(organizer.login, 'diamond_plugin_remove', organizer.id);
    },
  };
}
