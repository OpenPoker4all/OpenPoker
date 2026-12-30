// SPDX-License-Identifier: AGPL-3.0-only
// Nervix World 3D Salon & Fountain Square Bridge (bld_dangg).
// Creates idempotent server-side visit/badge claims with strict HTTPS origin validation.
// Never modifies Play Money balances, Cash Chips, or billing ledgers.
import { randomUUID } from 'node:crypto';

export const WORLD_DOOR_ID = 'bld_dangg';
export const WORLD_CLAIM_KINDS = Object.freeze(['session_end', 'freeroll_finish', 'freeroll_reg', 'club_salon']);

// Far above what one player can earn.
export const MAX_CLAIMS_PER_USER = 500;

function fail(message, status = 400, code = 'world_bridge_invalid') {
  throw Object.assign(new Error(message), { status, code });
}

export function normalizeWorldOrigin(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  let parsed;
  try { parsed = new URL(raw.trim()); } catch { return null; }
  if (parsed.protocol !== 'https:' || parsed.pathname !== '/' && parsed.pathname !== '' || parsed.search || parsed.hash) return null;
  return parsed.origin;
}

export function createWorldBridge({ db, worldOrigin = () => process.env.OPENPLAYERS_WORLD_ORIGIN || process.env.GGPOKER_WORLD_ORIGIN || '', now = Date.now }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS world_claims (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id),
      kind TEXT NOT NULL,
      source_id TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      claimed_at TEXT,
      UNIQUE(user_id, kind, source_id)
    );
    CREATE INDEX IF NOT EXISTS world_claims_user ON world_claims(user_id, created_at);
  `);

  const stamp = () => new Date(now()).toISOString();
  const origin = () => normalizeWorldOrigin(typeof worldOrigin === 'function' ? worldOrigin() : worldOrigin);

  function status(userId = null) {
    const resolved = origin();
    const claimsCount = userId ? db.prepare('SELECT COUNT(*) n FROM world_claims WHERE user_id=?').get(userId).n : 0;
    return {
      enabled: Boolean(resolved),
      worldOrigin: resolved,
      portal_url: resolved ? `${resolved}/?from=openplayers&door=${encodeURIComponent(WORLD_DOOR_ID)}` : null,
      door: WORLD_DOOR_ID,
      claimsCount,
    };
  }

  function createClaim({ userId, kind, sourceId = '' }) {
    if (!Number.isSafeInteger(userId) || userId < 1) fail('Invalid user ID.');
    if (!WORLD_CLAIM_KINDS.includes(kind)) fail(`Kind must be one of: ${WORLD_CLAIM_KINDS.join(', ')}.`);
    const cleanSource = typeof sourceId === 'string' ? sourceId.trim().slice(0, 120) : '';
    if (kind === 'freeroll_finish' && !cleanSource) fail('sourceId is required for freeroll_finish.');
    const resolved = origin();
    if (!resolved) fail('Nervix World origin is not configured with a valid HTTPS URL.', 503, 'world_unconfigured');

    const existing = db.prepare('SELECT * FROM world_claims WHERE user_id=? AND kind=? AND source_id=?').get(userId, kind, cleanSource);
    const id = existing ? existing.id : randomUUID();
    if (!existing) {
      if (db.prepare('SELECT COUNT(*) n FROM world_claims WHERE user_id=?').get(userId).n >= MAX_CLAIMS_PER_USER) fail('You have reached the limit of saved visits.', 429, 'world_claims_full');
      db.prepare('INSERT INTO world_claims(id,user_id,kind,source_id,created_at,claimed_at) VALUES (?,?,?,?,?,NULL)')
        .run(id, userId, kind, cleanSource, stamp());
    }
    const url = `${resolved}/?from=openplayers&door=${encodeURIComponent(WORLD_DOOR_ID)}&claim=${encodeURIComponent(id)}`;
    return { claimId: id, door: WORLD_DOOR_ID, kind, sourceId: cleanSource, url, replayed: Boolean(existing) };
  }

  function markViewed({ userId, claimId }) {
    if (!Number.isSafeInteger(userId) || userId < 1) fail('Invalid user ID.');
    if (typeof claimId !== 'string' || !claimId.trim()) fail('Invalid claimId.');
    const row = db.prepare('SELECT * FROM world_claims WHERE id=? AND user_id=?').get(claimId.trim(), userId);
    if (!row) fail('World claim not found.', 404, 'claim_not_found');
    if (!row.claimed_at) {
      db.prepare('UPDATE world_claims SET claimed_at=? WHERE id=?').run(stamp(), row.id);
    }
    return db.prepare('SELECT id,kind,source_id,created_at,claimed_at FROM world_claims WHERE id=?').get(row.id);
  }

  return { status, createClaim, markViewed };
}
