// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  BADGE_PALETTES,
  BADGE_EMBLEMS,
  BADGE_RIMS,
  deriveClubMonogram,
  ensureOrganizerBadge,
  withOrganizerBadges,
  withClubBadges,
} from './organizer-chip-badges.js';

test('deriveClubMonogram creates clean 1-2 char alphanumeric monograms with zero fiat symbols', () => {
  assert.equal(deriveClubMonogram('Red Club', 1), 'RC');
  assert.equal(deriveClubMonogram('Alpha', 2), 'AL');
  assert.equal(deriveClubMonogram('$100 € Club', 3), '1C');
  assert.equal(deriveClubMonogram('$$$ €€€', 7), 'C7');
  assert.equal(deriveClubMonogram('', 42), 'C2');
});

test('ensureOrganizerBadge assigns unique collision-free badges for 200 organizers and persists them', () => {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT)');
  const insertUser = db.prepare('INSERT INTO users(id, nick) VALUES (?, ?)');
  const seenCombos = new Set();
  const firstPass = [];

  for (let i = 1; i <= 200; i++) {
    insertUser.run(i, `Club ${i}`);
    const badge = ensureOrganizerBadge(db, i, `Club ${i}`);
    assert.ok(BADGE_PALETTES.includes(badge.palette));
    assert.ok(BADGE_EMBLEMS.includes(badge.emblem));
    assert.ok(BADGE_RIMS.includes(badge.rim));
    assert.match(badge.monogram, /^[A-Z0-9]{1,2}$/);
    const key = `${badge.palette}:${badge.rim}:${badge.emblem}`;
    assert.equal(seenCombos.has(key), false, `duplicate badge combo ${key} at organizer ${i}`);
    seenCombos.add(key);
    firstPass.push(badge);
  }

  // Persistence check: querying again returns identical badges.
  for (let i = 1; i <= 200; i++) {
    assert.deepEqual(ensureOrganizerBadge(db, i, 'Different Name'), firstPass[i - 1]);
  }
});

test('withOrganizerBadges and withClubBadges are non-mutating and attach unique badges', () => {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE users(id INTEGER PRIMARY KEY, nick TEXT); INSERT INTO users VALUES (2,'Red Club'),(5,'Blue Room');");
  const rows = [
    { organizer_id: 2, balance: 1000, organizer_name: 'Red Club' },
    { organizer_id: 5, balance: 250, organizer_name: 'Blue Room' },
  ];
  const enriched = withOrganizerBadges(db, rows);
  assert.equal(rows[0].badge, undefined, 'does not mutate input rows');
  assert.equal(enriched[0].badge.monogram, 'RC');
  assert.equal(enriched[1].badge.monogram, 'BR');
  assert.notEqual(
    `${enriched[0].badge.palette}:${enriched[0].badge.rim}:${enriched[0].badge.emblem}`,
    `${enriched[1].badge.palette}:${enriched[1].badge.rim}:${enriched[1].badge.emblem}`,
  );

  const clubs = withClubBadges(db, [{ id: 2, nick: 'Red Club' }, { ownerId: 5, name: 'Blue Room' }]);
  assert.deepEqual(clubs[0].badge, enriched[0].badge);
  assert.deepEqual(clubs[1].badge, enriched[1].badge);
});

test('scaling past 864 organizers falls back gracefully without throwing', () => {
  const db = new DatabaseSync(':memory:');
  const total = BADGE_PALETTES.length * BADGE_EMBLEMS.length * BADGE_RIMS.length;
  for (let i = 1; i <= total + 3; i++) {
    const badge = ensureOrganizerBadge(db, i, `Org ${i}`);
    assert.ok(badge.palette && badge.rim && badge.emblem && badge.monogram);
  }
  const count = db.prepare('SELECT COUNT(*) n FROM organizer_chip_badges').get().n;
  assert.equal(count, total + 3);
});
