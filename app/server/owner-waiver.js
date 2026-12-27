// SPDX-License-Identifier: AGPL-3.0-only
// Only effective access uses this connection-local view. Payments, refunds and
// administrative edits always use the original subscription records.
const configured = new WeakMap();
const eligible = 'is_admin=1 AND banned=0 AND deleted_at IS NULL';
export function configureOwnerWaiver(db, ownerId) {
  if (configured.get(db) === ownerId) return;
  if (configured.has(db)) db.exec('DROP VIEW IF EXISTS temp.effective_service_memberships');
  if (!Number.isSafeInteger(ownerId) || ownerId < 1) {
    configured.delete(db);
    return;
  }
  db.exec(`CREATE TEMP VIEW effective_service_memberships AS
    WITH owner AS (SELECT id FROM users WHERE id=${ownerId} AND ${eligible})
    SELECT user_id,role,active,expires_at FROM organizer_billing_memberships
      WHERE user_id NOT IN (SELECT id FROM owner) OR role NOT IN ('organizer','contributor')
    UNION ALL SELECT id,'organizer',1,'9999-12-31T00:00:00.000Z' FROM owner
    UNION ALL SELECT id,'contributor',1,'9999-12-31T00:00:00.000Z' FROM owner`);
  db.prepare('INSERT INTO audit_log(actor,action,detail) VALUES (?,?,?)')
    .run('system','owner_service_waiver_enabled',JSON.stringify({user_id:ownerId}));
  configured.set(db,ownerId);
}
export function membershipSource(db) {
  return configured.has(db) ? 'temp.effective_service_memberships' : 'organizer_billing_memberships';
}
export function ownerCovered(db,id) {
  return configured.has(db) && id === configured.get(db) && !!db.prepare(`SELECT 1 FROM users WHERE id=? AND ${eligible}`).get(id);
}
