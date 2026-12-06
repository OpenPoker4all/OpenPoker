// SPDX-License-Identifier: AGPL-3.0-only
// Scheduled-tournament bots get poker nicks and mixed countries instead of "Tournament Bot N".
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { rotationBotProfile, renameLegacyRotationBots } from './rotation-bot-profile.js';

const root = path.resolve(import.meta.dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('each bot position gets a distinct poker nick and a spread of countries', () => {
  const profiles = Array.from({ length: 60 }, (_, k) => rotationBotProfile(k));
  assert.equal(new Set(profiles.map((p) => p.nick)).size, 60);
  assert.ok(profiles.every((p) => !/Tournament Bot/.test(p.nick) && /^[A-Za-z]+\d*$/.test(p.nick)));
  assert.equal(profiles[0].nick, 'SpewySally');
  assert.equal(profiles[27].nick, 'SpewySally2');
  assert.ok(new Set(profiles.slice(0, 12).map((p) => p.country)).size >= 10);
});

test('bots still named "Tournament Bot N" are renamed once; people and renamed bots are left alone', () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users (id INTEGER PRIMARY KEY, nick TEXT, country TEXT DEFAULT 'RO');
    CREATE TABLE play_rotation_bots (position INTEGER PRIMARY KEY, user_id INTEGER NOT NULL UNIQUE);
    INSERT INTO users (id, nick) VALUES (1, 'Tournament Bot 1'), (2, 'Tournament Bot 2'), (3, 'Tournament Bot 9'), (4, 'RiverRat');
    INSERT INTO play_rotation_bots VALUES (0, 1), (1, 2), (2, 4);`);
  assert.equal(renameLegacyRotationBots(db), 2);
  const nicks = db.prepare('SELECT id, nick, country FROM users ORDER BY id').all().map((r) => ({ ...r }));
  assert.deepEqual(nicks.map((r) => r.nick), ['SpewySally', 'NitWizard', 'Tournament Bot 9', 'RiverRat']);
  assert.equal(nicks[0].country, rotationBotProfile(0).country);
  assert.equal(renameLegacyRotationBots(db), 0);
});

test('the server creates bots with a profile and renames old ones at startup', () => {
  const index = read('server/index.js');
  assert.match(index, /createBot:k=>\{const bot=rotationBotProfile\(k\);/);
  assert.match(index, /renameLegacyRotationBots\(db\);\nlet rotationPublishedAt/);
  assert.doesNotMatch(index, /'Tournament Bot '\+/);
});

test('the tournament page footer formats the balance like the event, and a running event reads "Live now"', () => {
  const lobby = read('src/components/tournaments/TournamentLobby.tsx');
  assert.match(lobby, /<span>Balance: <b>\{financial\(props\.balance\)\}<\/b><\/span>/);
  assert.match(lobby, /t\.status === 'running' \? 'Live now' : 'Starts in'/);
});
