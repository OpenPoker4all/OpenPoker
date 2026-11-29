// A satellite's lobby payouts award one seat per target buy-in collected.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startServer } from './test-helpers.js';

test('a seeded satellite pays one Sunday Major seat per target buy-in and the remainder in cash', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  let target;
  let satellite;
  try {
    target = db.prepare("SELECT buyin + fee AS value FROM tournaments WHERE name = 'Sunday Major $250K'").get();
    db.prepare("UPDATE tournaments SET entrants = 20, gtd = 0 WHERE id = 'sat-mid'").run();
    satellite = db.prepare("SELECT buyin + fee AS entry, ticket FROM tournaments WHERE id = 'sat-mid'").get();
  } finally { db.close(); }
  assert.ok(target?.value > 0, 'the target event is seeded');

  const res = await srv.get('/api/tournaments/sat-mid');
  assert.equal(res.status, 200);
  const pool = 20 * satellite.entry;
  const seats = Math.floor(pool / target.value);
  const seatRows = res.data.payouts.filter((row) => row.ticket);
  assert.equal(seatRows.length, seats);
  assert.ok(seatRows.every((row, i) => row.place === i + 1 && row.ticket === satellite.ticket && row.amount === 0));
  const cash = pool - seats * target.value;
  assert.deepEqual(res.data.payouts.filter((row) => !row.ticket), cash > 0 ? [{ place: seats + 1, amount: cash }] : []);
});
