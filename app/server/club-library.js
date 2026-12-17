// SPDX-License-Identifier: AGPL-3.0-only
import { CASINO_MARKETPLACE_PLUGIN_IDS, casinoMarketplacePlugin } from './casino-marketplace-plugins.js';

export function clubLibrary(db, owner, now = new Date().toISOString()) {
  const productColumns = new Set(db.prepare('PRAGMA table_info(marketplace_products)').all().map((column) => column.name));
  const freeCasinoAccess = ['status', 'pricing', 'access_scope'].every((column) => productColumns.has(column))
    ? `p.id IN (${CASINO_MARKETPLACE_PLUGIN_IDS.map(() => '?').join(',')}) AND p.status='available' AND p.pricing='free' AND p.access_scope='organizer'`
    : '0';
  return db.prepare(`SELECT p.id,p.name,p.summary,p.category FROM marketplace_products p
    WHERE EXISTS (SELECT 1 FROM marketplace_entitlements e WHERE e.product_id=p.id AND e.user_id=?
      AND e.status='active' AND (e.expires_at IS NULL OR e.expires_at>?))
    OR EXISTS (SELECT 1 FROM marketplace_paid_access a JOIN marketplace_orders o ON o.id=a.order_id
      WHERE a.product_id=p.id AND a.user_id=? AND a.status='active' AND o.status='paid'
      AND a.starts_at<=? AND (a.expires_at IS NULL OR a.expires_at>?))
    OR (${freeCasinoAccess})
    ORDER BY p.name,p.id`).all(owner,now,owner,now,now,...(freeCasinoAccess === '0' ? [] : CASINO_MARKETPLACE_PLUGIN_IDS)).map((product) => {
      const plugin = casinoMarketplacePlugin(product.id);
      return plugin ? { ...product, creator: plugin.creator, play_path: plugin.play_path } : product;
    });
}
export function clubOrders(db,owner){
  return db.prepare(`SELECT o.id,p.name,o.status,o.price_cents,o.currency,o.created_at FROM marketplace_orders o
    JOIN marketplace_products p ON p.id=o.product_id WHERE o.buyer_user_id=? ORDER BY o.created_at DESC,o.id DESC`).all(owner);
}
