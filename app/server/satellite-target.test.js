import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { registerSatelliteTarget, retryStuckSatelliteSeats, refundSatelliteSeats, cashOutStrandedSatelliteSeats, convertSpareHouseSeats, admittedBySatellite } from './satellite-target.js';

function fixture(target = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,tickets INTEGER NOT NULL);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,target_tournament_id TEXT,mode TEXT,status TEXT,enabled INTEGER,chip_economy INTEGER,play_money INTEGER,private INTEGER,ruleset TEXT,start_at TEXT,max_players INTEGER,entrants INTEGER,buyin INTEGER,fee INTEGER,starting_stack INTEGER,name TEXT);
    CREATE TABLE tourney_regs(tournament_id TEXT,user_id INTEGER,entry_id TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,PRIMARY KEY(tournament_id,user_id));
    CREATE TABLE tourney_award_entries(tournament_id TEXT,user_id INTEGER,entry_id TEXT,PRIMARY KEY(tournament_id,user_id));
    CREATE TABLE transactions(id INTEGER PRIMARY KEY,user_id INTEGER,kind TEXT,currency TEXT,amount INTEGER,balance_after INTEGER,memo TEXT,session_id TEXT,reference TEXT,tournament_id TEXT,created_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,reference));
    INSERT INTO users VALUES(1,1);
  `);
  const future = new Date(Date.now() + 3600000).toISOString();
  db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('sat', 'major', 'SATELLITE', 'completed', 1, 0, 1, 0, '', future, 9, 2, 0, 0, 1000, 'Satellite');
  db.prepare('INSERT INTO tournaments VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run('major', null, 'STANDARD', target.status || 'registering', target.enabled ?? 1, target.chip_economy ?? 0, 1, 0, target.ruleset || '', target.start_at || future, target.max_players ?? 9, target.entrants ?? 2, 1000, 100, 10000, 'Major');
  db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
    VALUES(1,'satellite_win','TICKET',1,1,'Satellite ticket','source-entry','satellite:ticket:sat','sat')`).run();
  db.exec('ALTER TABLE tournaments ADD COLUMN owner_id INTEGER');
  return db;
}

test("an organizer's private satellite seats its winner in that organizer's own private event only", () => {
  const db = fixture();
  try {
    db.prepare('UPDATE tournaments SET private=1, owner_id=7').run();
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'registered', targetTournamentId: 'major' });
  } finally { db.close(); }
  for (const [satellite, target] of [[{ private: 1, owner: 7 }, { private: 1, owner: 8 }], [{ private: 0, owner: 7 }, { private: 1, owner: 7 }]]) {
    const other = fixture();
    try {
      other.prepare('UPDATE tournaments SET private=?, owner_id=? WHERE id=?').run(satellite.private, satellite.owner, 'sat');
      other.prepare('UPDATE tournaments SET private=?, owner_id=? WHERE id=?').run(target.private, target.owner, 'major');
      assert.equal(registerSatelliteTarget(other, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable', JSON.stringify({ satellite, target }));
      assert.equal(other.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
    } finally { other.close(); }
  }
});

test('a bound satellite ticket registers the winner without charging money', () => {
  const db = fixture();
  try {
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'registered', targetTournamentId: 'major' });
    assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE kind='tourney_buyin'").get().n, 0);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('major').entrants, 3);
    assert.ok(db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=1').get('major').entry_id);
    assert.equal(db.prepare("SELECT amount FROM transactions WHERE kind='satellite_target_redeem'").get().amount, -1);
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'registered', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('major').entrants, 3);
  } finally { db.close(); }
});

test('an unavailable target leaves the awarded ticket issued and records the reason', () => {
  const db = fixture({ enabled: 0 });
  try {
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'target_unavailable', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs').get().n, 0);
    assert.equal(db.prepare('SELECT status FROM satellite_target_receipts').get().status, 'target_unavailable');
  } finally { db.close(); }
});

test('unbound and target-stack satellites retain their legacy fungible ticket', () => {
  const db = fixture();
  try {
    db.prepare('UPDATE tournaments SET target_tournament_id=NULL WHERE id=?').run('sat');
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'unbound', targetTournamentId: null });
    db.prepare("UPDATE tournaments SET target_tournament_id='major' WHERE id=?").run('sat');
    db.prepare("UPDATE tournaments SET target_tournament_id='target_stack:1800' WHERE id=?").run('sat');
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'unbound', targetTournamentId: null });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
  } finally { db.close(); }
});

test('a wallet ticket without the source award receipt cannot register a target', () => {
  const db = fixture();
  try {
    db.prepare("DELETE FROM transactions WHERE kind='satellite_win'").run();
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'ticket_unavailable', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
  } finally { db.close(); }
});

test('special-format targets remain unavailable to the generic ticket admission path', () => {
  const db = fixture({ ruleset: 'play_flip_go' });
  try {
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'target_unavailable', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
  } finally { db.close(); }
});

test('a configured target rejects a non-satellite source at the module boundary', () => {
  const db = fixture();
  try {
    db.prepare("UPDATE tournaments SET mode='STANDARD' WHERE id='sat'").run();
    assert.throws(() => registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), /requires a satellite source/);
  } finally { db.close(); }
});

test('an injected admission failure rolls back the owned ticket award transaction and retry registers once', () => {
  const db = fixture();
  try {
    db.prepare("DELETE FROM transactions WHERE kind='satellite_win'").run();
    db.prepare('UPDATE users SET tickets=0 WHERE id=1').run();
    db.exec(`CREATE TRIGGER fail_target_admission BEFORE UPDATE OF entrants ON tournaments
      WHEN NEW.id='major' BEGIN SELECT RAISE(ABORT,'injected admission failure'); END`);
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=1').run();
      db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
        VALUES(1,'satellite_win','TICKET',1,1,'Satellite ticket','source-entry','satellite:ticket:sat','sat')`).run();
      assert.throws(() => registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', transactionOwned: true }), /injected admission failure/);
      db.exec('ROLLBACK');
    } catch (error) { try { db.exec('ROLLBACK'); } catch {} throw error; }
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE kind='satellite_win'").get().n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs').get().n, 0);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name='satellite_target_receipts'").get().n, 0);

    db.exec('DROP TRIGGER fail_target_admission; BEGIN IMMEDIATE');
    db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=1').run();
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
      VALUES(1,'satellite_win','TICKET',1,1,'Satellite ticket','source-entry','satellite:ticket:sat','sat')`).run();
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', transactionOwned: true }), { status: 'registered', targetTournamentId: 'major' });
    db.exec('COMMIT');
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'registered', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('major').entrants, 3);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE kind='satellite_target_redeem'").get().n, 1);
  } finally { db.close(); }
});

test('a recurring satellite registers a repeat winner again on a later run', () => {
  const db = fixture();
  try {
    const run1 = ':2026-12-02T18:00:00.000Z', run2 = ':2026-12-03T18:00:00.000Z';
    const award = (key) => db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
      VALUES(1,'satellite_win','TICKET',1,1,'Satellite ticket','entry','satellite:ticket:sat' || ?,'sat')`).run(key);
    award(run1);
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', runKey: run1 }).status, 'registered');
    const first = db.prepare("SELECT entry_id FROM tourney_regs WHERE tournament_id='major' AND user_id=1").get().entry_id;
    assert.ok(first.endsWith(run1), 'the target entry carries the run');
    // The target is played and comes back; the same player wins the satellite again.
    db.prepare("DELETE FROM tourney_regs WHERE tournament_id='major'").run();
    db.prepare('UPDATE users SET tickets=1 WHERE id=1').run();
    award(run2);
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', runKey: run2 }).status, 'registered');
    const second = db.prepare("SELECT entry_id FROM tourney_regs WHERE tournament_id='major' AND user_id=1").get().entry_id;
    assert.notEqual(second, first, 'a new target entry, so its prize receipt is new too');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE kind='satellite_target_redeem'").get().n, 2);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
  } finally { db.close(); }
});

/** The winner had already entered the target themselves before winning the satellite. */
function alreadyEntered(db, entryId = 'paid-entry') {
  db.prepare('INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run('major', 1, entryId);
  db.prepare('UPDATE tournaments SET entrants=entrants+1 WHERE id=?').run('major');
}

test('a winner who had already paid for the target gets that entry refunded and the ticket takes the seat', () => {
  const db = fixture();
  try {
    alreadyEntered(db);
    const entrants = db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('major').entrants;
    const refunded = [];
    const refundPriorEntry = (target) => {
      refunded.push(target.id);
      db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=1').run(target.id);
      db.prepare('UPDATE tournaments SET entrants=entrants-1 WHERE id=?').run(target.id);
      return true;
    };
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', refundPriorEntry }), { status: 'registered', targetTournamentId: 'major' });
    assert.deepEqual(refunded, ['major'], 'the earlier entry is refunded once');
    assert.match(db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=1').get('major').entry_id, /^satellite:sat:1/);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0, 'the ticket is used for the seat');
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get('major').entrants, entrants, 'still one seat for this player');
  } finally { db.close(); }
});

test('a full target still converts the entry of a winner who is already in it', () => {
  const db = fixture();
  try {
    alreadyEntered(db);
    db.prepare('UPDATE tournaments SET max_players=entrants WHERE id=?').run('major');
    const refundPriorEntry = (target) => {
      db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=1').run(target.id);
      db.prepare('UPDATE tournaments SET entrants=entrants-1 WHERE id=?').run(target.id);
      return true;
    };
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', refundPriorEntry }), { status: 'registered', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
  } finally { db.close(); }
});

test('when the earlier entry cannot be refunded it stands and the ticket becomes a value ticket', () => {
  for (const refundPriorEntry of [undefined, () => false]) {
    const db = fixture();
    try {
      alreadyEntered(db);
      assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', refundPriorEntry }), { status: 'converted', targetTournamentId: 'major' });
      assert.equal(db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=1').get('major').entry_id, 'paid-entry');
      assert.equal(seat(db).kind, 'value');
      assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
    } finally { db.close(); }
  }
});

test('a seat already won through another satellite is not refunded', () => {
  const db = fixture();
  try {
    alreadyEntered(db, 'satellite:other:1');
    let asked = 0;
    const result = registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', refundPriorEntry: () => { asked += 1; return true; } });
    assert.deepEqual(result, { status: 'converted', targetTournamentId: 'major' });
    assert.equal(asked, 0, 'there is no paid entry to give back');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
  } finally { db.close(); }
});

const seat = db => db.prepare("SELECT * FROM user_tickets WHERE source_reference='satellite:ticket:sat'").get();

test('a registered satellite seat is recorded as a typed ticket used once for that entry', () => {
  const db = fixture();
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    const entryId = db.prepare("SELECT entry_id FROM tourney_regs WHERE tournament_id='major' AND user_id=1").get().entry_id;
    const row = seat(db);
    assert.equal(row.kind, 'seat');
    assert.equal(row.state, 'redeemed');
    assert.equal(row.redeemed_entry_id, entryId);
    assert.equal(row.original_target_tournament_id, 'major');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0, 'the count moves once');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE currency='TICKET' AND amount=-1").get().n, 1);
  } finally { db.close(); }
});

test('a seat whose target cannot take it yet stays an issued seat ticket', () => {
  const db = fixture({ enabled: 0 });
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    assert.equal(seat(db).kind, 'seat');
    assert.equal(seat(db).state, 'issued');
  } finally { db.close(); }
});

for (const [label, target] of [
  ['already running', { status: 'running' }],
  ['finished', { status: 'completed' }],
  ['past its start', { start_at: new Date(Date.now() - 3600000).toISOString() }],
]) {
  test(`a house Play Money seat whose target is ${label} becomes a value ticket worth its buy-in plus fee`, () => {
    const db = fixture(target);
    try {
      assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'converted', targetTournamentId: 'major' });
      assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'converted', targetTournamentId: 'major' });
      const row = seat(db);
      assert.equal(row.kind, 'value');
      assert.equal(row.value, 1100);
      assert.equal(row.state, 'issued');
      assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1, 'the player keeps the ticket');
      assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs').get().n, 0);
      assert.equal(db.prepare('SELECT status FROM satellite_target_receipts').get().status, 'converted');
    } finally { db.close(); }
  });
}

// Two house satellites can feed one event, so the same player may win both.
test('a second house seat in the same target becomes a value ticket and the first seat stands', () => {
  const db = fixture();
  try {
    db.prepare(`INSERT INTO tournaments SELECT 'sat2',target_tournament_id,mode,status,enabled,chip_economy,play_money,private,ruleset,
      start_at,max_players,entrants,buyin,fee,starting_stack,name,owner_id FROM tournaments WHERE id='sat'`).run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'registered');
    db.prepare('UPDATE users SET tickets=tickets+1 WHERE id=1').run();
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
      VALUES(1,'satellite_win','TICKET',1,1,'Satellite ticket','source-entry-2','satellite:ticket:sat2','sat2')`).run();

    for (let attempt = 0; attempt < 2; attempt += 1) {
      assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat2' }), { status: 'converted', targetTournamentId: 'major' });
    }

    const spare = db.prepare("SELECT kind,state,value FROM user_tickets WHERE source_reference='satellite:ticket:sat2'").get();
    assert.deepEqual({ ...spare }, { kind: 'value', state: 'issued', value: 1100 });
    assert.equal(seat(db).state, 'redeemed');
    assert.equal(db.prepare('SELECT entry_id FROM tourney_regs WHERE user_id=1').get().entry_id, 'satellite:sat:1');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1, 'the player keeps the spare ticket');
    assert.equal(db.prepare("SELECT entrants FROM tournaments WHERE id='major'").get().entrants, 3, 'one player, one entry');
  } finally { db.close(); }
});

test('a seat for a USD target never converts', () => {
  const db = fixture({ status: 'running' });
  try {
    db.prepare("UPDATE tournaments SET play_money=0 WHERE id='major'").run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    assert.equal(seat(db).kind, 'seat');
  } finally { db.close(); }
});

test('an older house satellite seats its winner in the older house event it feeds', () => {
  const db = fixture();
  try {
    db.prepare('UPDATE tournaments SET play_money=0').run();
    assert.deepEqual(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }), { status: 'registered', targetTournamentId: 'major' });
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
    assert.equal(seat(db).state, 'redeemed');
  } finally { db.close(); }
});

test('a winner already seated in the older house event keeps the ticket for its next run', () => {
  const db = fixture();
  try {
    db.prepare('UPDATE tournaments SET play_money=0').run();
    db.prepare("INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES('major',1,'paid')").run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'still seated in this run');
    assert.equal(seat(db).state, 'issued');

    db.prepare("DELETE FROM tourney_regs WHERE tournament_id='major'").run();
    assert.deepEqual(retryStuckSatelliteSeats(db).map((s) => s.status), ['registered']);
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'seated once');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
  } finally { db.close(); }
});

test('an entry another ticket paid for is not swapped for this one', () => {
  const db = fixture();
  try {
    db.prepare('UPDATE tournaments SET play_money=0').run();
    db.prepare("UPDATE tournaments SET start_at='2020-01-01T00:00:00Z' WHERE id='major'").run();
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("UPDATE tournaments SET start_at='2999-01-01T00:00:00Z' WHERE id='major'").run();
    db.prepare("INSERT INTO user_tickets(user_id,kind,target_tournament_id,state,source_reference,redeemed_entry_id) VALUES(1,'seat','major','redeemed','other','manual')").run();
    db.prepare("INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES('major',1,'manual')").run();
    let refunds = 0;
    const changed = retryStuckSatelliteSeats(db, { refundPriorEntryFor: () => () => { refunds += 1; return true; } });
    assert.deepEqual([changed, refunds], [[], 0]);
    assert.equal(seat(db).state, 'issued', 'the ticket waits for the next run');
    assert.equal(db.prepare('SELECT entry_id FROM tourney_regs WHERE user_id=1').get().entry_id, 'manual');
  } finally { db.close(); }
});

test('an organizer satellite or target never uses the older house rule', () => {
  for (const id of ['sat', 'major']) {
    const db = fixture();
    try {
      db.prepare('UPDATE tournaments SET play_money=0').run();
      db.prepare('UPDATE tournaments SET owner_id=7 WHERE id=?').run(id);
      assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable', id);
      assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
    } finally { db.close(); }
  }
});

test('a leftover house seat becomes a value ticket once; an organizer seat is left alone', () => {
  const leftover = (owner) => {
    const db = fixture({ status: 'completed' });
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("UPDATE satellite_target_receipts SET status='already_registered'").run();
    db.prepare("UPDATE user_tickets SET kind='seat',value=NULL,target_tournament_id='major'").run();
    db.prepare("UPDATE tournaments SET owner_id=? WHERE id='sat'").run(owner);
    return db;
  };
  const db = leftover(null);
  const organizer = leftover(7);
  try {
    assert.deepEqual(convertSpareHouseSeats(db), [{ userId: 1, sourceTournamentId: 'sat', status: 'converted' }]);
    assert.deepEqual(convertSpareHouseSeats(db), []);
    const ticket = seat(db);
    assert.deepEqual([ticket.kind, ticket.state, ticket.value], ['value', 'issued', 1100]);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1, 'the ticket count does not move');
    assert.deepEqual(convertSpareHouseSeats(organizer), []);
    assert.equal(seat(organizer).kind, 'seat');
  } finally { db.close(); organizer.close(); }
});

test('every winner of one satellite gets a seat in the target', () => {
  const db = fixture();
  try {
    db.prepare('INSERT INTO users VALUES(2,1)').run();
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
      VALUES(2,'satellite_win','TICKET',1,1,'Satellite ticket','source-entry-2','satellite:ticket:sat','sat')`).run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'registered');
    assert.equal(registerSatelliteTarget(db, { userId: 2, sourceTournamentId: 'sat' }).status, 'registered');
    const rows = db.prepare("SELECT user_id,state FROM user_tickets WHERE source_reference='satellite:ticket:sat' ORDER BY user_id").all();
    assert.deepEqual(rows.map(r => [r.user_id, r.state]), [[1, 'redeemed'], [2, 'redeemed']]);
  } finally { db.close(); }
});

test('a seat that could not be registered is retried once the target has room', () => {
  const db = fixture({ entrants: 9 });
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable', 'the target is full');
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'still full: nothing changes');
    assert.equal(db.prepare("SELECT status FROM satellite_target_receipts").get().status, 'target_unavailable');

    db.prepare("UPDATE tournaments SET entrants=8 WHERE id='major'").run();
    assert.deepEqual(retryStuckSatelliteSeats(db), [{ userId: 1, sourceTournamentId: 'sat', status: 'registered', targetTournamentId: 'major' }]);
    assert.equal(db.prepare("SELECT user_id FROM tourney_regs WHERE tournament_id='major'").get().user_id, 1);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0, 'the ticket is spent once');
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'a registered seat is not retried');
  } finally { db.close(); }
});

test('the retry skips targets that have started or closed, and keeps per-run tickets apart', () => {
  const db = fixture({ entrants: 9 });
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("UPDATE tournaments SET entrants=0, status='running' WHERE id='major'").run();
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'a running target is not retried');
  } finally { db.close(); }

  const run = fixture({ entrants: 9 });
  try {
    run.prepare("UPDATE transactions SET reference='satellite:ticket:sat:2026-12-04T10:00:00.000Z'").run();
    registerSatelliteTarget(run, { userId: 1, sourceTournamentId: 'sat', runKey: ':2026-12-04T10:00:00.000Z' });
    run.prepare("UPDATE tournaments SET entrants=0 WHERE id='major'").run();
    assert.equal(retryStuckSatelliteSeats(run)[0]?.status, 'registered', 'the run key is recovered from the ticket reference');
    assert.match(run.prepare("SELECT entry_id FROM tourney_regs").get().entry_id, /:2026-12-04T10:00:00\.000Z$/);
  } finally { run.close(); }
});

// A wallet stub standing in for db.js: records each payment once per reference.
function wallet() {
  const paid = new Map();
  const pay = (userId, amount, reference) => { if (paid.has(reference)) return false; paid.set(reference, { userId, amount }); return true; };
  return { paid, pay };
}

test('cancelling the target refunds each ticket entry the seat value, once', () => {
  const db = fixture();
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'registered');
    const { paid, pay } = wallet();
    assert.equal(refundSatelliteSeats(db, 'major', pay), 1);
    assert.deepEqual([...paid.values()], [{ userId: 1, amount: 1100 }], 'the target buy-in plus fee');
    assert.equal(db.prepare('SELECT status FROM satellite_target_receipts WHERE user_id=1').get().status, 'refunded');
    assert.equal(refundSatelliteSeats(db, 'major', pay), 0, 'a repeat cancel refunds nothing');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0, 'the ticket stays spent: its value was refunded');
  } finally { db.close(); }
});

test('a ticket entrant who already cashed keeps the prize, not the seat value', () => {
  const db = fixture();
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,reference,tournament_id)
      VALUES(1,'tourney_payout','PLAY',500,500,'Major — finished 3rd','place:major:3','major')`).run();
    const { paid, pay } = wallet();
    assert.equal(refundSatelliteSeats(db, 'major', pay), 0);
    assert.equal(paid.size, 0);
  } finally { db.close(); }
});

const strandedFixture = (target) => {
  const db = fixture(target);
  db.exec('ALTER TABLE tournaments ADD COLUMN target_buyin INTEGER NOT NULL DEFAULT 0');
  db.prepare("UPDATE tournaments SET target_buyin=1100, owner_id=7").run(); // an organizer's satellite and target
  return db;
};

test('a seat whose target has started is paid its value and the unused ticket is spent', () => {
  const db = strandedFixture({ status: 'running' });
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 1);
    assert.deepEqual([...paid.values()], [{ userId: 1, amount: 1100 }]);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
    assert.equal(db.prepare("SELECT amount FROM transactions WHERE kind='satellite_seat_cashout'").get().amount, -1);
    assert.equal(db.prepare('SELECT status FROM satellite_target_receipts WHERE user_id=1').get().status, 'paid_out');
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 0, 'paid once');
  } finally { db.close(); }
});

test('a seat whose target was deleted is paid its value', () => {
  const db = strandedFixture({ status: 'completed' });
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("DELETE FROM tournaments WHERE id='major'").run();
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 1);
    assert.equal([...paid.values()][0].amount, 1100, 'the stored seat value when the target is gone');
  } finally { db.close(); }
});

test('a house satellite seat is never cashed out: it becomes a value ticket for the next run', () => {
  const db = strandedFixture({ status: 'running' });
  try {
    db.prepare('UPDATE tournaments SET owner_id=NULL').run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'converted');
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 0);
    assert.equal(paid.size, 0);
  } finally { db.close(); }
});

test('the seat is valued at the target\'s live buy-in plus fee', () => {
  const db = strandedFixture({ status: 'running' });
  try {
    db.prepare("UPDATE tournaments SET target_buyin=1000 WHERE id='sat'").run();
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    const { paid, pay } = wallet();
    cashOutStrandedSatelliteSeats(db, pay);
    assert.equal([...paid.values()][0].amount, 1100);
  } finally { db.close(); }
});

test('a seat whose own ticket award is missing is not paid from another ticket', () => {
  const db = strandedFixture({ status: 'running' });
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("DELETE FROM transactions WHERE kind='satellite_win'").run();
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 0);
    assert.equal(paid.size, 0);
  } finally { db.close(); }
});

test('a winner who already held a seat they cannot be refunded for is paid the seat value', () => {
  const db = strandedFixture();
  try {
    db.prepare("INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES('major',1,'paid-entry')").run();
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat', refundPriorEntry: () => false }).status, 'already_registered');
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 1);
    assert.equal([...paid.values()][0].amount, 1100);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 0);
  } finally { db.close(); }
});

test('a seat still waiting for a future target with room is left to the retry', () => {
  const db = strandedFixture({ max_players: 2, entrants: 2 });
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 0);
    assert.equal(paid.size, 0);
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1);
  } finally { db.close(); }
});

test('a seat won through a satellite counts as having entered, so a re-entry needs no invitation', () => {
  const db = fixture();
  try {
    assert.equal(admittedBySatellite(db, 'major', 1), false);
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'registered');
    // Busting removes the registration row; the admission still stands.
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=1').run('major');
    assert.equal(admittedBySatellite(db, 'major', 1), true);
    assert.equal(admittedBySatellite(db, 'other', 1), false);
    assert.equal(admittedBySatellite(db, 'major', 2), false);
  } finally { db.close(); }
});

const seatState = db => db.prepare("SELECT state FROM user_tickets WHERE source_reference='satellite:ticket:sat'").get()?.state;

test("an organizer's seat for a started target is not converted: it is paid its value and the seat ticket settled", () => {
  const db = strandedFixture({ status: 'running' });
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    assert.equal(seatState(db), 'issued');
    const { pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 1);
    assert.equal(seatState(db), 'paid_out', 'the paid-out seat can no longer be used');
  } finally { db.close(); }
});

test('a house seat for a full future target waits for the retry instead of converting', () => {
  const db = fixture({ entrants: 9 });
  try {
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable');
    assert.equal(db.prepare("SELECT kind FROM user_tickets WHERE source_reference='satellite:ticket:sat'").get().kind, 'seat');
  } finally { db.close(); }
});

test('a cancelled target settles the refunded seat ticket, so it is never also given back', () => {
  const db = fixture();
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    const { pay } = wallet();
    assert.equal(refundSatelliteSeats(db, 'major', pay), 1);
    assert.equal(seatState(db), 'paid_out');
  } finally { db.close(); }
});

test('a stranded seat already used for an entry is not paid out again', () => {
  const db = strandedFixture({ status: 'running' });
  try {
    registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' });
    db.prepare("UPDATE user_tickets SET state='redeemed', redeemed_entry_id='e1'").run();
    db.prepare('UPDATE users SET tickets=2').run(); // another ticket the player holds
    const { paid, pay } = wallet();
    assert.equal(cashOutStrandedSatelliteSeats(db, pay).length, 0);
    assert.equal(paid.size, 0);
  } finally { db.close(); }
});

test('a seat ticket the player already redeemed by hand is never retried into a second entry', () => {
  const db = fixture({ entrants: 9 });
  try {
    db.prepare('UPDATE users SET tickets=2 WHERE id=1').run(); // the award plus one unrelated ticket
    assert.equal(registerSatelliteTarget(db, { userId: 1, sourceTournamentId: 'sat' }).status, 'target_unavailable', 'the target is full');
    // The player uses the awarded seat ticket through normal registration of the target's earlier run.
    db.prepare(`UPDATE user_tickets SET state='redeemed',redeemed_entry_id='manual-entry' WHERE source_reference='satellite:ticket:sat'`).run();
    db.prepare('UPDATE users SET tickets=tickets-1 WHERE id=1').run();
    // The target recurs with room again.
    db.prepare("UPDATE tournaments SET entrants=2 WHERE id='major'").run();
    retryStuckSatelliteSeats(db);
    assert.equal(db.prepare("SELECT count(*) n FROM tourney_regs WHERE tournament_id='major' AND user_id=1").get().n, 0, 'no second registration');
    assert.equal(db.prepare('SELECT tickets FROM users WHERE id=1').get().tickets, 1, 'the unrelated ticket is not consumed');
    const receipt = db.prepare('SELECT status,entry_id FROM satellite_target_receipts').get();
    assert.deepEqual({ ...receipt }, { status: 'registered', entry_id: 'manual-entry' }, 'the receipt records the hand redemption and is final');
    assert.deepEqual(retryStuckSatelliteSeats(db), [], 'nothing left to retry');
  } finally { db.close(); }
});
