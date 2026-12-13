// Bot-only hand histories (showcase events, bot tables) filled the live disk: 240,187 of 243,924
// saved hands on 2026-12-06 had no human in them, about 40,000 a day. They are pruned after a
// day; any hand a person played, or that a report points at, is kept.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { BOT_HAND_RETENTION_MS, createHandRetention } from './hand-retention.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-06T12:00:00Z');
const sqlTime = (ms) => new Date(ms).toISOString().replace('T', ' ').slice(0, 19);

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE hands (id INTEGER PRIMARY KEY AUTOINCREMENT, hand_no INTEGER NOT NULL, players TEXT, hand_id TEXT, created_at TEXT);
    CREATE TABLE reports (id INTEGER PRIMARY KEY, hand_id TEXT);`);
  const add = (players, ageMs, handId = null) => db.prepare('INSERT INTO hands(hand_no, players, hand_id, created_at) VALUES(1, ?, ?, ?)')
    .run(JSON.stringify(players), handId, sqlTime(NOW - ageMs)).lastInsertRowid;
  return { db, add, ids: () => db.prepare('SELECT id FROM hands ORDER BY id').all().map((r) => Number(r.id)) };
}

const bot = (seat) => ({ seat, isBot: true });
const human = (seat) => ({ seat, isBot: false });

test('a bot-only hand older than a day is pruned', () => {
  const { db, add, ids } = fixture();
  add([bot(1), bot(2)], 2 * DAY);
  assert.equal(createHandRetention(db).prune(NOW), 1);
  assert.deepEqual(ids(), []);
});

test('hands a person played are kept however old; a seat sitting out does not count', () => {
  const { db, add, ids } = fixture();
  const played = add([human(1), bot(2)], 30 * DAY);
  const sittingOut = add([{ ...human(1), inHand: false }, bot(2), bot(3)], 2 * DAY);
  const unknown = add([{ seat: 1 }, bot(2)], 2 * DAY);
  createHandRetention(db).prune(NOW);
  assert.deepEqual(ids(), [Number(played), Number(unknown)].sort((a, b) => a - b));
  assert.ok(!ids().includes(Number(sittingOut)), 'a human sitting out was not dealt in: bots played it');
});

test('recent bot hands, reported hands and malformed rows are kept', () => {
  const { db, add, ids } = fixture();
  const recent = add([bot(1), bot(2)], DAY / 2);
  const reported = add([bot(1), bot(2)], 3 * DAY, 'h-77');
  db.prepare('INSERT INTO reports(hand_id) VALUES(?)').run('h-77');
  const empty = add([], 3 * DAY);
  const broken = db.prepare('INSERT INTO hands(hand_no, players, created_at) VALUES(1, ?, ?)').run('not json', sqlTime(NOW - 3 * DAY)).lastInsertRowid;
  assert.equal(createHandRetention(db).prune(NOW), 0);
  assert.deepEqual(ids(), [recent, reported, empty, broken].map(Number));
});

test('pruning runs in small batches so the table is never locked for long', () => {
  const { db, add, ids } = fixture();
  for (let i = 0; i < 5; i += 1) add([bot(1), bot(2)], 2 * DAY);
  const retention = createHandRetention(db, { batchSize: 2 });
  assert.equal(retention.prune(NOW), 2);
  assert.equal(ids().length, 3);
  assert.equal(retention.prune(NOW), 2);
  assert.equal(retention.prune(NOW), 1);
  assert.equal(retention.prune(NOW), 0);
});

test('the retention window is one day and rejects bad settings', () => {
  assert.equal(BOT_HAND_RETENTION_MS, DAY);
  const { db } = fixture();
  assert.throws(() => createHandRetention(db, { batchSize: 0 }));
  assert.throws(() => createHandRetention(db, { maxAgeMs: -1 }));
});

test('the server prunes bot hands on a timer and logs failures', () => {
  const server = readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(server, /import \{ createHandRetention, BOT_HAND_PRUNE_EVERY_MS \} from '\.\/hand-retention\.js';/);
  assert.match(server, /setInterval\(\(\) => \{\s*try \{ handRetention\.prune\(Date\.now\(\)\); \} catch \(error\) \{ console\.error\('bot hand prune failed', error\); \}\s*\}, BOT_HAND_PRUNE_EVERY_MS\)\.unref\(\);/);
});

test('older live tournament hands survive pruning until completion without blocking later batches', () => {
  const { db, add, ids } = fixture();
  db.exec(`ALTER TABLE hands ADD COLUMN tournament_id TEXT;
    CREATE TABLE tournaments(id TEXT PRIMARY KEY, status TEXT);
    INSERT INTO tournaments VALUES ('scheduled','running'), ('finished','completed'), ('showcase-nlh-1','running');`);
  const retention = createHandRetention(db, { batchSize: 1 });
  const hand = (event) => {
    const id = add([bot(1), bot(2)], 2 * DAY);
    db.prepare('UPDATE hands SET tournament_id=? WHERE id=?').run(event, id);
    return id;
  };
  const live = hand('scheduled');
  hand('finished');
  const demo = hand('showcase-nlh-1');
  const cash = hand(null);
  assert.equal(retention.prune(NOW), 1);
  assert.deepEqual(ids(), [live, demo, cash]);
  assert.equal(retention.prune(NOW), 1);
  assert.equal(retention.prune(NOW), 1);
  assert.equal(retention.prune(NOW), 0);
  assert.deepEqual(ids(), [live]);
  db.exec("UPDATE tournaments SET status='completed' WHERE id='scheduled'");
  assert.equal(retention.prune(NOW), 1);
  assert.deepEqual(ids(), []);
  db.close();
});
