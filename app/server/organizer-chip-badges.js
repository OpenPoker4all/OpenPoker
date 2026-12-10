// SPDX-License-Identifier: AGPL-3.0-only

export const BADGE_PALETTES = [
  'crimson', 'cobalt', 'emerald', 'amber',
  'violet', 'teal', 'coral', 'indigo',
  'jade', 'ruby', 'gold', 'slate',
];

export const BADGE_EMBLEMS = [
  'spade', 'heart', 'diamond', 'club',
  'crown', 'star', 'bolt', 'shield',
  'flame', 'anchor', 'gem', 'hex',
];

export const BADGE_RIMS = [
  'classic', 'stripe', 'dots', 'notch', 'ring', 'double',
];

const TOTAL_COMBOS = BADGE_PALETTES.length * BADGE_EMBLEMS.length * BADGE_RIMS.length;

/** Derive a 1-2 character uppercase alphanumeric monogram (never fiat symbols). */
export function deriveClubMonogram(name, organizerId) {
  const clean = String(name || '')
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase();
  }
  if (words.length === 1 && words[0].length >= 2) {
    return words[0].slice(0, 2).toUpperCase();
  }
  if (words.length === 1 && words[0].length === 1) {
    return words[0].toUpperCase();
  }
  const idStr = String(Math.max(1, Math.trunc(Number(organizerId) || 1)));
  return `C${idStr.slice(-1)}`;
}

function comboAt(index) {
  const i = ((index % TOTAL_COMBOS) + TOTAL_COMBOS) % TOTAL_COMBOS;
  const paletteIdx = i % BADGE_PALETTES.length;
  const emblemIdx = Math.floor(i / BADGE_PALETTES.length) % BADGE_EMBLEMS.length;
  const rimIdx = Math.floor(i / (BADGE_PALETTES.length * BADGE_EMBLEMS.length)) % BADGE_RIMS.length;
  return {
    palette: BADGE_PALETTES[paletteIdx],
    emblem: BADGE_EMBLEMS[emblemIdx],
    rim: BADGE_RIMS[rimIdx],
  };
}

function deterministicStart(organizerId) {
  const n = Math.max(1, Math.trunc(Number(organizerId) || 1));
  return (Math.imul(n, 2654435761) >>> 0) % TOTAL_COMBOS;
}

export function deterministicClubBadge(organizerId, clubName = '') {
  const combo = comboAt(deterministicStart(organizerId));
  return {
    ...combo,
    monogram: deriveClubMonogram(clubName, organizerId),
  };
}

function ensureTable(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS organizer_chip_badges (
      organizer_id INTEGER PRIMARY KEY,
      palette TEXT NOT NULL,
      rim TEXT NOT NULL,
      emblem TEXT NOT NULL,
      monogram TEXT NOT NULL,
      combo_key TEXT NOT NULL UNIQUE,
      updated_at TEXT NOT NULL
    );
  `);
}

function resolveClubName(db, organizerId, hintName) {
  if (hintName && String(hintName).trim()) return String(hintName).trim();
  try {
    const profile = db.prepare('SELECT name FROM organizer_club_profiles WHERE owner_id=?').get(organizerId);
    if (profile?.name) return profile.name;
  } catch { /* table may not exist in isolated unit tests */ }
  try {
    const user = db.prepare('SELECT nick FROM users WHERE id=?').get(organizerId);
    if (user?.nick) return user.nick;
  } catch { /* ignore */ }
  return '';
}

/**
 * Return the organizer's persistent unique Club Chip Badge, automatically
 * assigning and storing a collision-free visual badge on first access.
 */
export function ensureOrganizerBadge(db, organizerId, clubName = '') {
  const id = Math.trunc(Number(organizerId));
  if (!Number.isSafeInteger(id) || id < 1) return deterministicClubBadge(1, clubName);
  if (!db) return deterministicClubBadge(id, clubName);
  ensureTable(db);
  const existing = db.prepare('SELECT palette, rim, emblem, monogram FROM organizer_chip_badges WHERE organizer_id=?').get(id);
  if (existing) return { palette: existing.palette, rim: existing.rim, emblem: existing.emblem, monogram: existing.monogram };

  const name = resolveClubName(db, id, clubName);
  const monogram = deriveClubMonogram(name, id);
  const start = deterministicStart(id);
  const ts = new Date().toISOString();
  const insert = db.prepare(`
    INSERT OR IGNORE INTO organizer_chip_badges (organizer_id, palette, rim, emblem, monogram, combo_key, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  for (let offset = 0; offset < TOTAL_COMBOS; offset++) {
    const combo = comboAt(start + offset);
    const comboKey = `${combo.palette}:${combo.rim}:${combo.emblem}`;
    const res = insert.run(id, combo.palette, combo.rim, combo.emblem, monogram, comboKey, ts);
    if (res.changes > 0) {
      return { palette: combo.palette, rim: combo.rim, emblem: combo.emblem, monogram };
    }
    const raced = db.prepare('SELECT palette, rim, emblem, monogram FROM organizer_chip_badges WHERE organizer_id=?').get(id);
    if (raced) return { palette: raced.palette, rim: raced.rim, emblem: raced.emblem, monogram: raced.monogram };
  }

  // Fallback after 864 unique base combinations: still auto-assigns deterministically without error.
  const combo = comboAt(start);
  insert.run(id, combo.palette, combo.rim, combo.emblem, monogram, `${combo.palette}:${combo.rim}:${combo.emblem}:#${id}`, ts);
  const fallbackRow = db.prepare('SELECT palette, rim, emblem, monogram FROM organizer_chip_badges WHERE organizer_id=?').get(id);
  return fallbackRow
    ? { palette: fallbackRow.palette, rim: fallbackRow.rim, emblem: fallbackRow.emblem, monogram: fallbackRow.monogram }
    : { ...combo, monogram };
}

/** Non-mutating helper that attaches a unique `badge` to each Cash Chip balance row. */
export function withOrganizerBadges(db, balances) {
  if (!Array.isArray(balances) || !balances.length) return balances;
  return balances.map((row) => ({
    ...row,
    badge: ensureOrganizerBadge(db, row.organizer_id, row.organizer_name || ''),
  }));
}

/** Non-mutating helper that attaches a unique `badge` to each club row ({ id, nick } or { ownerId, name, nick }). */
export function withClubBadges(db, clubs) {
  if (!Array.isArray(clubs) || !clubs.length) return clubs;
  return clubs.map((club) => {
    const id = club.ownerId ?? club.id ?? club.organizer_id;
    const name = club.name || club.nick || club.organizer_name || '';
    return { ...club, badge: ensureOrganizerBadge(db, id, name) };
  });
}
