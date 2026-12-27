import { verifyClubEntryPayment } from './club-entry-provider.js';
import { createClubEntryLedger } from './club-entry-ledger.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createOrganizerClubs } from './organizer-clubs.js';

function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE users(id INTEGER PRIMARY KEY,login TEXT,nick TEXT,avatar TEXT,country TEXT,banned INTEGER DEFAULT 0,deleted_at TEXT,email TEXT);
    INSERT INTO users VALUES (1,'host','Host','a.png','RO',0,NULL,'private@host'),(2,'second','Second','','US',0,NULL,'private@second'),(3,'player','Player','','GB',0,NULL,'private@player'),(4,'guest_deadbeef-abc','Guest','','RO',0,NULL,'guest@private'),(5,'banned','Banned','','RO',1,NULL,'banned@private'),(6,'guest_normal','Legitimate','','CA',0,NULL,'legitimate@private');
    CREATE TABLE organizer_billing_memberships(user_id INTEGER,role TEXT,active INTEGER,expires_at TEXT,PRIMARY KEY(user_id,role));
    INSERT INTO organizer_billing_memberships VALUES (1,'organizer',1,'2026-03-01T00:00:00.000Z'),(2,'organizer',1,'2026-03-01T00:00:00.000Z'),(4,'organizer',1,'2026-03-01T00:00:00.000Z'),(5,'organizer',1,'2026-03-01T00:00:00.000Z'),(6,'organizer',1,'2026-03-01T00:00:00.000Z');
    CREATE TABLE tables(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER);
    INSERT INTO tables VALUES ('cash',1,1,0),('free',1,1,1),('public',1,0,0),('empty',2,1,0);
    CREATE TABLE hands(id INTEGER PRIMARY KEY,table_id TEXT,created_at TEXT);
    INSERT INTO hands VALUES (1,'cash','2026-01-20T00:00:00.000Z'),(2,'free','2026-01-20T00:00:00.000Z'),(3,'public','2026-01-20T00:00:00.000Z');
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,owner_id INTEGER,private INTEGER,play_money INTEGER,start_at TEXT,entrants INTEGER,status TEXT);
    INSERT INTO tournaments VALUES ('paid',1,1,0,'2026-01-20T00:00:00.000Z',8,'completed'),('free',1,1,1,'2026-01-20T00:00:00.000Z',99,'completed'),('future',2,1,0,'2027-01-20T00:00:00.000Z',9999,'completed'),('registering',2,1,0,'2026-01-20T00:00:00.000Z',9999,'registering');
    CREATE TABLE organizer_chip_journals(id INTEGER PRIMARY KEY,organizer_id INTEGER,kind TEXT,amount INTEGER,created_at TEXT);
    INSERT INTO organizer_chip_journals VALUES (1,1,'rake',30,'2026-01-20T00:00:00.000Z'),(2,1,'transfer',9999,'2026-01-20T00:00:00.000Z');
  `);
  let time = Date.parse('2026-02-01T00:00:00.000Z');
  return { db, clubs: createOrganizerClubs({ db, now: () => time }), advance: (ms) => { time += ms; } };
}

test('directory is public-safe, ranked by commercial activity, and excludes empty-table inflation and inactive users', () => {
  const { clubs } = fixture(); const result = clubs.directory();
  assert.deepEqual(result.clubs.map((club) => club.ownerId), [1, 2, 6]);
  assert.equal(result.clubs[0].hands30d, 1); assert.equal(result.clubs[0].tournamentEntrants30d, 8); assert.equal(result.clubs[0].cashChipRake30d, 30);
  assert.equal(result.clubs[1].hands30d, 0); assert.ok(result.clubs[0].score > result.clubs[1].score);
  assert.equal(result.clubs[1].tournamentEntrants30d, 0);
  assert.ok(!JSON.stringify(result).includes('private@'));
  assert.equal(clubs.directory({ search: 'second' }).clubs[0].ownerId, 2);
});

test('profiles enforce ownership, safe bounds, and active membership expiry', () => {
  const f = fixture();
  assert.throws(() => f.clubs.updateProfile({ ownerId: 1, actorId: 2, name: 'No' }), (e) => e.code === 'owner_required');
  assert.throws(() => f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: '<b>x</b>' }), /HTML/);
  const profile = f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Free Club', description: 'Friendly games', entryFeeCents: 0 });
  assert.equal(profile.entryFeeCents, 0); assert.equal(profile.name, 'Free Club');
  f.advance(31 * 86_400_000); assert.throws(() => f.clubs.profile(1, 3), (e) => e.code === 'organizer_inactive');
});

test('free joins are pending and idempotent, owners approve, leave removes, and rejected reapply has cooldown', () => {
  const f = fixture(); f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Free', entryFeeCents: 0 });
  assert.deepEqual(f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'Hi' }), { status: 'pending' });
  assert.deepEqual(f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'Changed' }), { status: 'pending' });
  assert.equal(f.clubs.members({ organizerId: 1, actorId: 1 })[0].message, 'Hi');
  assert.deepEqual(f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve' }), { status: 'approved' });
  assert.equal(f.clubs.canEnter(1, 3), true); assert.deepEqual(f.clubs.leave({ organizerId: 1, userId: 3 }), { status: 'removed' }); assert.equal(f.clubs.canEnter(1, 3), false);
  f.clubs.requestJoin({ organizerId: 1, userId: 3 }); f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'reject' });
  assert.throws(() => f.clubs.requestJoin({ organizerId: 1, userId: 3 }), (e) => e.code === 'join_cooldown');
});

test('paid clubs require settlement and cannot be manually approved', () => {
  const f = fixture();
  f.clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Paid', entryFeeCents: 100 });
  assert.throws(() => f.clubs.requestJoin({ organizerId: 1, userId: 3 }), (e) => e.code === 'payment_required');
  f.db.prepare("INSERT INTO organizer_club_members VALUES(1,3,'pending','',?,?)").run('2026-02-01T00:00:00.000Z', '2026-02-01T00:00:00.000Z');
  assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve' }), (e) => e.code === 'payment_required');
  assert.deepEqual(f.clubs.approvePaid({ organizerId: 1, userId: 3 }), { status: 'approved' });
  assert.deepEqual(f.clubs.approvePaid({ organizerId: 1, userId: 3 }), { status: 'approved' });
  assert.equal(f.clubs.canEnter(1, 3), true);
});

test('verified receipt unlocks the paying member only and applies the split once', () => {
  const { db, clubs } = fixture();
  const bonuses = [];
  clubs.updateProfile({ ownerId: 1, actorId: 1, name: 'Paid', entryFeeCents: 100 });
  const ledger = createClubEntryLedger({db,clubs,merchantId:'dedicated',publisherUserId:2,grantBonus: b => bonuses.push(b)});
  const order = ledger.create({organizerId:1,userId:3,quotedFeeCents:100,paymentLinkId:'fixture-link',idempotencyKey:'knock'});
  const paid = {id:'22222222-2222-4222-8222-222222222222',status:'paid',test:false,customerReference:order.reference,paymentLinkId:order.paymentLinkId,network:'polygon',currencyToken:'USDC',amountBaseUnits:'1000000',amountReceivedBaseUnits:'1000000',transactionId:'fixture-tx',paidAt:order.createdAt,recipientWallet:'fixture-wallet'};
  assert.equal(clubs.canEnter(1,3),false);
  assert.throws(()=>verifyClubEntryPayment(order,{...paid,status:'pending'}));
  const receipt = verifyClubEntryPayment(order,paid);
  const {payment} = ledger.settle(receipt);
  assert.equal(clubs.canEnter(1,3),true);
  assert.equal(clubs.canEnter(1,6),false);
  assert.equal(ledger.settle(receipt).applied,false);
  assert.deepEqual(bonuses.map(b=>[b.amountCents,b.nonredeemable]),[[64,true]]);
  assert.equal(ledger.earnings(2).netCents,16);
  assert.equal(payment.platformRoyaltyCents,20);
});

test('expired organizers disappear from every sort and page even with the highest activity', () => {
  const {db,clubs}=fixture();
  db.prepare('UPDATE organizer_billing_memberships SET expires_at=? WHERE user_id=1').run('2026-01-31');
  for (const rank of [true,false]) {
    assert.deepEqual(clubs.directory({rank}).clubs.map(c=>c.ownerId),[2,6]);
    assert.deepEqual(clubs.directory({rank,offset:2,limit:1}).clubs,[]);
  }
});

test('two used plugins outrank membership alone even with a lower points total', () => {
 const {db,clubs}=fixture();
 for(let i=100;i<200;i++){
   db.prepare('INSERT INTO users(id,login,nick) VALUES(?,?,?)').run(i,'player'+i,'Player');
   db.prepare("INSERT INTO organizer_club_members VALUES(2,?,'approved','','','')").run(i);
 }
 const [used,idle]=clubs.directory().clubs;
 assert.equal(used.ownerId,1); assert.equal(used.pluginsUsed,2);
 assert.equal(idle.ownerId,2); assert.equal(idle.pluginsUsed,0); assert.equal(idle.score,101);
 assert.ok(used.score<idle.score);
});

test('only current approved members count once toward reputation',()=>{
 const {clubs}=fixture(); const vote=stars=>clubs.vote({organizerId:1,userId:3,stars});
 assert.throws(()=>vote(5)); clubs.approvePaid({organizerId:1,userId:3});
 assert.throws(()=>vote(6)); vote(5); vote(3);
 assert.deepEqual({...clubs.profile(1).reputation},{votes:1,stars:3});
 assert.throws(()=>clubs.vote({organizerId:1,userId:1,stars:5}));
 clubs.leave({organizerId:1,userId:3}); assert.equal(clubs.profile(1).reputation.votes,0);
});

test('sign-in Clubs include only approved, active memberships in newest-first order', () => {
  const {db, clubs, advance} = fixture();
  clubs.directory();
  assert.deepEqual(clubs.signInClubs(3), []);
  clubs.approvePaid({ organizerId: 1, userId: 3 });
  advance(1000);
  clubs.approvePaid({ organizerId: 2, userId: 3 });
  assert.deepEqual(clubs.signInClubs(3).map(c => c.name), ['Second Club','Host Club']);
  advance(1000);
  clubs.approvePaid({ organizerId: 1, userId: 3 });
  assert.equal(clubs.signInClubs(3)[0].name, 'Second Club', 'renewal is not a new approval');
  assert.deepEqual(clubs.signInClubs(1), []);
  db.exec("UPDATE organizer_club_members SET status='pending' WHERE organizer_id=2");
  assert.equal(clubs.signInClubs(3).length, 1);
  advance(31 * 86400000);
  assert.deepEqual(clubs.signInClubs(3), []);
  db.close();
});

test("an owner's answer applies to the request they read, not to one sent after it was withdrawn", () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = listed();

  // The player withdraws and asks again before the owner's answer arrives.
  f.advance(1000); f.clubs.leave({ organizerId: 1, userId: 3 });
  f.advance(1000); f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  for (const decision of ['approve', 'reject']) {
    assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision, reviewedAt: read.updatedAt }),
      (error) => error.code === 'request_changed' && error.status === 409, decision);
  }
  const current = listed();
  assert.deepEqual([current.status, current.message], ['pending', 'second request'], 'the new request is untouched: no access, no cooldown');

  // The owner reads the new request and answers that one.
  assert.deepEqual(f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: current.updatedAt }), { status: 'approved' });
});

test('a request withdrawn and sent again within the same millisecond is still a different request', () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = listed();
  // No time passes between the three writes.
  f.clubs.leave({ organizerId: 1, userId: 3 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  assert.notEqual(listed().updatedAt, read.updatedAt);
  assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read.updatedAt }),
    (error) => error.code === 'request_changed');
  assert.equal(listed().message, 'second request');
});

test('requests withdrawn and sent again, time after time with no time passing, are each a different request', () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  const messages = ['first request', 'second request', 'third request', 'fourth request'];
  const seen = [];
  for (const message of messages) {
    if (seen.length) f.clubs.leave({ organizerId: 1, userId: 3 });
    f.clubs.requestJoin({ organizerId: 1, userId: 3, message });
    seen.push(listed().updatedAt);
  }
  assert.equal(new Set(seen).size, seen.length, 'no two requests carry the same time');
  for (const earlier of seen.slice(0, -1)) {
    assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: earlier }),
      (error) => error.code === 'request_changed');
  }
  assert.equal(listed().message, 'fourth request');
});

test('a request sent again after the clock was set back does not carry the time of the one before it', () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = listed();
  f.advance(-1);
  f.clubs.leave({ organizerId: 1, userId: 3 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  assert.ok(listed().updatedAt > read.updatedAt, 'the second request carries a later time');
  assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'reject', reviewedAt: read.updatedAt }),
    (error) => error.code === 'request_changed');
});

test('a request sent again after its row was removed outright does not carry a time used before', () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = listed();
  // Admin support removes a member row outright; nothing of the row is left, and no time passes.
  f.db.prepare('DELETE FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').run();
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  assert.ok(listed().updatedAt > read.updatedAt, 'the second request carries a later time');
  assert.throws(() => f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read.updatedAt }),
    (error) => error.code === 'request_changed');
});

test('a database that had member rows before the times were kept does not give one of their times again', () => {
  const f = fixture();
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  // As the build before this one left it: the request on its row, and no record of the times given out.
  f.db.exec('DELETE FROM organizer_club_member_clock');
  // This build starts on that database. Support removes the row outright, and the clock reads what it read then.
  const clubs = createOrganizerClubs({ db: f.db, now: () => Date.parse(read.updatedAt) });
  f.db.prepare('DELETE FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').run();
  clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  const listed = clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  assert.ok(listed.updatedAt > read.updatedAt, 'the second request carries a later time');
  assert.throws(() => clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read.updatedAt }),
    (error) => error.code === 'request_changed');
});

test('a request the build before this one wrote on this database takes a time of its own when this build starts again', () => {
  const f = fixture();
  const time = () => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').get().updated_at;
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = time(); // the owner's page keeps this

  // The build before this one runs on the same database. It times its writes by the clock alone, and the clock
  // gives the request the player sends again the time the first one carried.
  f.db.prepare("UPDATE organizer_club_members SET status='removed',updated_at=? WHERE organizer_id=1 AND user_id=3").run(read);
  f.db.prepare(`INSERT INTO organizer_club_members VALUES(1,3,'pending','second request',?,?)
    ON CONFLICT(organizer_id,user_id) DO UPDATE SET status='pending',message=excluded.message,updated_at=excluded.updated_at`).run(read, read);
  assert.equal(time(), read, 'as that build leaves it');

  // This build starts again, and the owner's page, open since the first request, answers.
  const clubs = createOrganizerClubs({ db: f.db, now: () => Date.parse(read) });
  assert.equal(Date.parse(time()), Date.parse(read) + 1, 'the request this build did not write has a time of its own');
  assert.throws(() => clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read }),
    (error) => error.code === 'request_changed' && error.status === 409);
  assert.throws(() => clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'reject', reviewedAt: read }),
    (error) => error.code === 'request_changed');
  const listed = clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  assert.equal(listed.message, 'second request');
  assert.deepEqual(clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: listed.updatedAt }), { status: 'approved' });
});

test('a request written during a rollback never takes, when this build starts again, the time of another one written during it', () => {
  const f = fixture();
  const time = (userId) => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=1 AND user_id=?').get(userId).updated_at;
  // The statements of the build before this one, which times its writes by the clock alone.
  const earlierBuild = {
    request: (userId, message, at) => f.db.prepare(`INSERT INTO organizer_club_members VALUES(1,?,'pending',?,?,?)
      ON CONFLICT(organizer_id,user_id) DO UPDATE SET status='pending',message=excluded.message,updated_at=excluded.updated_at`).run(userId, message, at, at),
    withdraw: (userId, at) => f.db.prepare("UPDATE organizer_club_members SET status='removed',updated_at=? WHERE organizer_id=1 AND user_id=?").run(at, userId),
  };
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const kept = time(3), after = (ms) => new Date(Date.parse(kept) + ms).toISOString();

  // That build runs on the same database. The player asks again, and the owner's page, still open, reads request A.
  earlierBuild.withdraw(3, kept); earlierBuild.request(3, 'request A', after(1));
  // The player withdraws A, the clock moves back, and the request sent after it is timed before it.
  earlierBuild.withdraw(3, after(1)); earlierBuild.request(3, 'request B', kept);
  // The same for a player whose first request ever is written by that build.
  earlierBuild.request(2, 'request A', after(1)); earlierBuild.withdraw(2, after(1)); earlierBuild.request(2, 'request B', kept);

  const clubs = createOrganizerClubs({ db: f.db, now: () => Date.parse(kept) });
  for (const userId of [3, 2]) {
    assert.ok(time(userId) > after(1), 'request B is later than every request of this player written before it');
    for (const reviewedAt of [after(1), kept]) {
      assert.throws(() => clubs.respond({ organizerId: 1, actorId: 1, userId, decision: 'approve', reviewedAt }),
        (error) => error.code === 'request_changed' && error.status === 409, 'an answer to request A, or to the first one, is refused');
    }
  }
  const listed = clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  assert.equal(listed.message, 'request B');
  assert.deepEqual(clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: listed.updatedAt }), { status: 'approved' });
});

test('after a rollback this build gives no request the time of one written during it, even when that row is gone', () => {
  const f = fixture();
  const time = () => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').get().updated_at;
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const kept = time(), read = new Date(Date.parse(kept) + 1).toISOString();
  // The build before this one: the player asks again, the owner's page reads that request, and the row is then deleted.
  f.db.prepare("UPDATE organizer_club_members SET status='removed',updated_at=? WHERE organizer_id=1 AND user_id=3").run(kept);
  f.db.prepare("UPDATE organizer_club_members SET status='pending',message='request A',updated_at=? WHERE organizer_id=1 AND user_id=3").run(read);
  f.db.prepare('DELETE FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').run();

  const clubs = createOrganizerClubs({ db: f.db, now: () => Date.parse(kept) });
  clubs.requestJoin({ organizerId: 1, userId: 3, message: 'request B' });
  assert.ok(time() > read, 'request B is later than request A');
  assert.throws(() => clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read }),
    (error) => error.code === 'request_changed' && error.status === 409);
});

test('starting again leaves a request this build wrote with the time it has', () => {
  const f = fixture();
  const time = () => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').get().updated_at;
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const read = time();
  const clubs = createOrganizerClubs({ db: f.db, now: () => Date.parse(read) + 5000 });
  assert.equal(time(), read);
  assert.deepEqual(clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: read }), { status: 'approved' });
});

test('a request that waited before this build is moved by one millisecond, once', () => {
  const f = fixture();
  const time = () => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=1 AND user_id=3').get().updated_at;
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const written = time();
  // As a database is before this build: the request on its row, and no note of who wrote it.
  f.db.exec('DELETE FROM organizer_club_request_times');
  createOrganizerClubs({ db: f.db, now: () => Date.parse(written) + 86_400_000 });
  assert.equal(Date.parse(time()), Date.parse(written) + 1, 'the owner still reads when it was sent');
  const moved = time();
  createOrganizerClubs({ db: f.db, now: () => Date.parse(written) + 2 * 86_400_000 });
  assert.equal(time(), moved, 'and it is not moved again');
});

test('a rejection is timed by the clock: the wait to apply again is 24 hours even when request times run ahead of it', () => {
  const f = fixture();
  const listed = () => f.clubs.members({ organizerId: 1, actorId: 1 }).find((member) => member.userId === 3);
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  // The clock is set back an hour. Request times keep going forward, so they now run an hour ahead of it.
  f.advance(-3_600_000);
  f.clubs.leave({ organizerId: 1, userId: 3 });
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'reject', reviewedAt: listed().updatedAt });
  f.advance(86_400_000 - 1);
  assert.throws(() => f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'too soon' }), (error) => error.code === 'join_cooldown');
  f.advance(2);
  assert.deepEqual(f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'a day later' }), { status: 'pending' });
});

test('only a join request takes its time from the kept record: an answer, a paid approval and a removal are timed by the clock', () => {
  const f = fixture();
  const time = (organizerId) => f.db.prepare('SELECT updated_at FROM organizer_club_members WHERE organizer_id=? AND user_id=3').get(organizerId).updated_at;
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'first request' });
  const first = time(1);
  // The clock is set back an hour. Request times keep going forward, so they now run an hour ahead of it.
  f.advance(-3_600_000);
  const clock = new Date(Date.parse(first) - 3_600_000).toISOString();
  f.clubs.leave({ organizerId: 1, userId: 3 });
  assert.equal(time(1), clock, 'a removal');
  f.clubs.requestJoin({ organizerId: 1, userId: 3, message: 'second request' });
  assert.ok(time(1) > first, 'a request is later than the request before it, whatever the clock says');
  f.clubs.respond({ organizerId: 1, actorId: 1, userId: 3, decision: 'approve', reviewedAt: time(1) });
  assert.equal(time(1), clock, 'an approval');
  f.clubs.approvePaid({ organizerId: 2, userId: 3 });
  assert.equal(time(2), clock, 'a paid approval in another Club');
});

test('the owner page says which request it answers, and shows the current one when the answer is refused', () => {
  const read = (file) => fs.readFileSync(new URL(file, import.meta.url), 'utf8');
  assert.match(read('./index.js'), /organizerClubs\.respond\(\{organizerId:actor\.id,actorId:actor\.id,userId:Number\(reply\[1\]\),decision:\(\{approved:'approve',rejected:'reject'\}\)\[body\.decision\],reviewedAt:body\.reviewedAt\}\)/);
  assert.match(read('../src/lib/organizers-api.ts'), /respond: \(userId: number, decision: 'approved' \| 'rejected', reviewedAt: string\) => toSameBuild\(\(\) => request<\{ status: string \}>\(`\/api\/organizers\/me\/requests\/\$\{encodeURIComponent\(userId\)\}\/respond`, 'POST', \{ decision, reviewedAt \}\)\)/);
  const page = read('../src/components/OrganizerClubHome.tsx');
  assert.match(page, /await organizersApi\.respond\(request\.userId, decision, request\.updatedAt\);/);
  assert.match(page, /if \(\(failure as \{ status\?: number \}\)\.status === 409\) await showRequests\(\)/, 'a request that changed or was already answered is shown as it is now');
  const clubPage = read('../src/pages/Organizers.tsx');
  for (const decision of ['approved', 'rejected']) assert.ok(clubPage.includes(`organizersApi.respond(request.userId, '${decision}', request.updatedAt)`), decision);
});
