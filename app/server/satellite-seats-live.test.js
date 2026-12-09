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
  db.exec('PRAGMA busy_timeout = 5000');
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

test('a hosted event named like the target cannot set the seat value, and hosted satellites keep one seat', async (t) => {
  const srv = await startServer();
  t.after(() => srv.stop());
  const db = new DatabaseSync(path.join(srv.dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    db.prepare("UPDATE tournaments SET entrants = 20, gtd = 0 WHERE id = 'sat-mid'").run();
    const target = db.prepare("SELECT id FROM tournaments WHERE name = 'Sunday Major $250K'").get();
    // A private, user-hosted copy of the target with a 1-chip entry that starts first.
    db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,gtd,start_at,status,entrants,mode,owner_id,private)
      VALUES ('home-fake','Sunday Major $250K',1,0,0,'2000-01-01T00:00:00.000Z','registering',0,'STANDARD',1,1)`).run();
    // A user-hosted satellite pointing at the real target (left listable so the lobby can be read).
    db.prepare(`INSERT INTO tournaments (id,name,buyin,fee,gtd,start_at,status,entrants,mode,ticket,owner_id,private)
      VALUES ('home-sat','Home step',100000,0,0,'2099-01-01T00:00:00.000Z','registering',20,'SATELLITE',?,1,0)`).run(target.id);
  } finally { db.close(); }

  const real = await srv.get('/api/tournaments/sat-mid');
  assert.equal(real.status, 200);
  assert.ok(real.data.payouts.filter((row) => row.ticket).length < 20, 'the 1-chip hosted copy does not hand the whole field a seat');

  const hosted = await srv.get('/api/tournaments/home-sat');
  assert.equal(hosted.status, 200);
  assert.equal(hosted.data.payouts.filter((row) => row.ticket).length, 1, 'a hosted satellite pays one seat');
});
