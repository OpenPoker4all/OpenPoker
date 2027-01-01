import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { BOT_STANDINGS_RETENTION_MS, ensureFinalStandings, finalStandings, keepFinalStandings, lastResult, saveFinalStandings } from './final-standings.js';
import { openFixtureDb, sleep, startServer } from './test-helpers.js';

function fixture(tournament = {}) {
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE users(id INTEGER PRIMARY KEY,nick TEXT);
    CREATE TABLE tournaments(id TEXT PRIMARY KEY,run_id TEXT,status TEXT,mode TEXT,ticket TEXT,entrants INTEGER,starting_stack INTEGER,blind_speed INTEGER,
      ruleset TEXT,chip_economy INTEGER,start_at TEXT,award_run TEXT DEFAULT '',payout_curve TEXT);
    CREATE TABLE transactions(id INTEGER PRIMARY KEY,user_id INTEGER,tournament_id TEXT,kind TEXT,amount INTEGER,currency TEXT,reference TEXT,created_at TEXT);
    INSERT INTO users VALUES(1,'Ana'),(2,'Bo'),(3,'Cy'),(4,'Di');`);
  ensureFinalStandings(db);
  const t = { mode: 'STANDARD', ticket: '', entrants: 4, ...tournament };
  db.prepare("INSERT INTO tournaments(id,run_id,status,mode,ticket,entrants,starting_stack,blind_speed) VALUES('cup','run1','running',?,?,?,10000,10)")
    .run(t.mode, t.ticket, t.entrants);
  return db;
}

const complete = (db) => db.exec("UPDATE tournaments SET status='completed' WHERE id='cup'");
const event = (db) => db.prepare("SELECT * FROM tournaments WHERE id='cup'").get();
const kept = (db) => db.prepare('SELECT COUNT(*) n FROM tournament_final_standings').get().n;

function room(ops = {}, extra = {}) {
  return {
    id: 'cup', ops, tournament: { level: 3 },
    payouts: () => [{ place: 1, amount: 700 }, { place: 2, amount: 300 }],
    finished: [{ id: 4, nick: 'Di', place: 4, payout: 0 }, { id: 'bot-x', nick: 'Demo Bot', place: 3, payout: 0 }, { id: 2, nick: 'Bo', place: 2, payout: 300 }],
    ...extra,
  };
}

test('a crowned event keeps every place, prize and the last blinds, bots without accounts included', () => {
  const db = fixture();
  try {
    const r = keepFinalStandings(db, room({ persistWinner: () => complete(db) }));
    r.ops.persistWinner({ playerId: 1, nick: 'Ana', prize: 700 });
    db.exec("UPDATE users SET nick='Ana Maria' WHERE id=1");
    const saved = finalStandings(db, event(db));
    assert.deepEqual(saved.players.map((p) => [p.rank, p.id, p.nick, p.payout, p.isBot, p.finished]), [
      [1, 1, 'Ana Maria', 700, false, true], [2, 2, 'Bo', 300, false, true], [3, 'bot-x', 'Demo Bot', 0, true, true], [4, 4, 'Di', 0, false, true],
    ]);
    assert.deepEqual(saved.payouts, [{ place: 1, amount: 700 }, { place: 2, amount: 300 }]);
    assert.equal(saved.blinds.level, 3);
    assert.ok(saved.blinds.bb > saved.blinds.sb);
  } finally { db.close(); }
});

test('settling again replaces the same record and never touches the ledger', () => {
  const db = fixture();
  try {
    const r = keepFinalStandings(db, room({ persistWinner: () => complete(db) }));
    for (let i = 0; i < 3; i += 1) r.ops.persistWinner({ playerId: 1, nick: 'Ana', prize: 700 });
    assert.equal(kept(db), 1);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM transactions').get().n, 0);
  } finally { db.close(); }
});

test('several seat winners are listed as qualified with their ticket, not given invented places', () => {
  const db = fixture({ mode: 'SATELLITE', ticket: 'Sunday Major' });
  try {
    const r = keepFinalStandings(db, room({ persistSatelliteWinners: () => complete(db) }, {
      payouts: () => [{ place: 1, amount: 0, ticket: 'Sunday Major' }, { place: 2, amount: 0, ticket: 'Sunday Major' }, { place: 3, amount: 50 }],
      finished: [{ id: 4, nick: 'Di', place: 4, payout: 0 }, { id: 3, nick: 'Cy', place: 3, payout: 50 }],
    }));
    r.ops.persistSatelliteWinners({ winners: [{ id: 1, nick: 'Ana', place: 1, prize: 0, ticket: 'Sunday Major' }, { id: 2, nick: 'Bo', place: 2, prize: 0, ticket: 'Sunday Major' }] });
    assert.deepEqual(finalStandings(db, event(db)).players.map((p) => [p.finish ?? p.rank, p.nick, p.payout, p.ticket]), [
      ['Qualified', 'Ana', 0, 'Sunday Major'], ['Qualified', 'Bo', 0, 'Sunday Major'], [3, 'Cy', 50, undefined], [4, 'Di', 0, undefined],
    ]);
  } finally { db.close(); }
});

test('a repeated event never shows an earlier run, and an unfinished one shows nothing', () => {
  const db = fixture();
  try {
    assert.equal(saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 700, place: 1 }] }), false, 'a running event has no result');
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 700, place: 1 }] });
    assert.ok(finalStandings(db, event(db)));
    db.exec("UPDATE tournaments SET status='registering',run_id='run2'");
    assert.equal(finalStandings(db, event(db)), null);
    complete(db);
    assert.equal(finalStandings(db, event(db)), null, 'the next run has its own result');
  } finally { db.close(); }
});

test('a reopened event names who was paid last time, and the viewer finds their own place', () => {
  const db = fixture();
  try {
    assert.equal(lastResult(db, event(db)), null, 'a first run has nothing before it');
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 700, place: 1 }], now: 1000 });
    assert.equal(lastResult(db, event(db)), null, 'a finished event shows its own result');
    db.exec("UPDATE tournaments SET status='registering',run_id='run2'");
    const places = (viewer) => lastResult(db, event(db), viewer).players.map((p) => [p.rank, p.nick, p.payout]);
    assert.deepEqual(places(), [[1, 'Ana', 700], [2, 'Bo', 300]]);
    assert.deepEqual(places(2), [[1, 'Ana', 700], [2, 'Bo', 300]], 'a paid viewer is not listed twice');
    assert.deepEqual(places(4), [[1, 'Ana', 700], [2, 'Bo', 300], [4, 'Di', 0]]);
    assert.equal(lastResult(db, event(db)).entrants, 4);
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 3, nick: 'Cy', prize: 500, place: 1 }], now: 2000 });
    db.exec("UPDATE tournaments SET status='running',run_id='run3'");
    assert.deepEqual(places()[0], [1, 'Cy', 500], 'only the latest run');
  } finally { db.close(); }
});

test('an event held for reconciliation is not recorded, and a record that fails never undoes the settlement', (t) => {
  const db = fixture();
  try {
    const held = keepFinalStandings(db, room({ closeAbandoned: () => false }));
    assert.equal(held.ops.closeAbandoned({ tournamentId: 'cup' }), false);
    assert.equal(kept(db), 0);
    db.exec('DROP TABLE tournament_final_standings');
    const logged = t.mock.method(console, 'error', () => {});
    const r = keepFinalStandings(db, room({ persistWinner: () => complete(db) }));
    r.ops.persistWinner({ playerId: 1, nick: 'Ana', prize: 700 });
    assert.equal(event(db).status, 'completed');
    assert.equal(logged.mock.callCount(), 1);
  } finally { db.close(); }
});

test('old results are removed only when no person played', () => {
  const db = fixture();
  try {
    complete(db);
    const winners = [{ id: 1, nick: 'Ana', prize: 700, place: 1 }];
    saveFinalStandings(db, room(), { winners, isBot: () => true, now: 1000 });
    db.exec("UPDATE tournaments SET run_id='run2'");
    saveFinalStandings(db, room(), { winners, isBot: (id) => id !== 1, now: 1000 });
    db.exec("UPDATE tournaments SET run_id='run3'");
    saveFinalStandings(db, room(), { winners, isBot: () => true, now: 1001 + BOT_STANDINGS_RETENTION_MS });
    assert.deepEqual(db.prepare('SELECT run_id FROM tournament_final_standings ORDER BY run_id').all().map((r) => r.run_id), ['run2', 'run3']);
  } finally { db.close(); }
});

test('live: a finished event names its champion and field after a restart and after its hands are gone', { timeout: 60_000 }, async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  try {
    const admin = await srv.login('admin', 'admin123');
    const created = await srv.post('/api/admin/tournaments', { token: admin, body: {
      id: 'kept', name: 'kept', buyin: 100, fee: 0, gtd: 0, start_at: new Date(Date.now() + 3600_000).toISOString(),
      status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 10, late_reg: 0 } });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    const players = [];
    for (const login of ['kept_a', 'kept_b']) {
      const { token, user } = (await srv.post('/api/auth/register', { body: { login, nick: login, password: 'secret12' } })).data;
      assert.equal((await srv.post('/api/tournaments/kept/register', { token })).status, 200);
      players.push({ token, id: user.id });
    }
    srv.makeDue('kept');
    const [winner, leaver] = players;
    const play = await srv.post('/api/tournaments/kept/play', { token: leaver.token });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    const view = async () => (await srv.get('/api/tournaments/kept', { token: winner.token })).data;
    const sock = srv.socket(leaver.token);
    await sock.opened;
    sock.send({ type: 'join_table', tableId: play.data.tableId });
    await sock.nextType('joined');
    sock.send({ type: 'leave_table', tableId: play.data.tableId });
    let done;
    for (let i = 0; i < 200; i += 1) { done = await view(); if (done.tournament?.status === 'completed') break; await sleep(100); }
    await sock.close();
    await sock.close();
    assert.equal(done.tournament.status, 'completed');

    const expected = [[1, winner.id], [2, leaver.id]];
    const places = (d) => d.players.map((p) => [p.rank, p.id]);
    assert.deepEqual(places(done), expected);
    assert.deepEqual(done.champion, { id: winner.id, nick: 'kept_a' });
    assert.ok(done.finalBlinds.bb > 0);

    await srv.stop();
    const db = openFixtureDb(dataDir);
    try {
      db.exec('DELETE FROM hands');
      assert.equal(kept(db), 1);
      // A Battle that finished before results were kept still quotes the prizes it paid.
      db.prepare(`INSERT INTO tournaments(id,name,ruleset,mode,play_money,buyin,fee,entrants,max_players,status,start_at)
        VALUES('old-battle','Old Battle','play_mystery_battle','MYSTERY',1,92,8,18,18,'completed',?)`).run(new Date().toISOString());
    } finally { db.close(); }
    srv = await startServer({ dataDir, env: { GGPOKER_TOURNEY_SCHEDULER_MS: '500' } });
    assert.deepEqual(places(await view()), expected);
    // The daily event reopens for tomorrow on its own once its results room has closed.
    let reopened;
    for (let i = 0; i < 200; i += 1) { reopened = await view(); if (reopened.tournament.status === 'registering') break; await sleep(100); }
    assert.equal(reopened.tournament.status, 'registering');
    assert.equal(reopened.champion, undefined);
    assert.deepEqual(places(reopened.lastResult), [[1, winner.id]], 'the winner was the only one paid');
    const own = (await srv.get('/api/tournaments/kept', { token: leaver.token })).data;
    assert.deepEqual(places(own.lastResult), expected, 'the other player also sees their own place');
    assert.ok(Date.now() - reopened.lastResult.finishedAt < 60_000);
    const battle = (await srv.get('/api/tournaments/old-battle')).data;
    assert.equal(battle.prizePool, 900);
    assert.deepEqual(battle.payouts.map((p) => p.amount), [400, 300, 200]);
    const listed = (await srv.get('/api/tournaments')).data.tournaments.find((t) => t.id === 'old-battle');
    assert.equal(listed.prizePool, 900, 'the list and the lobby quote the same pool');
  } finally { await srv.stop(); }
});

test('table deal shares and title reserve appear once in the saved standings for this run', () => {
  const db = fixture();
  try {
    complete(db);
    const r = room({}, {
      deal: { status: 'made', shares: [{id:1, amount:477}, {id:2, amount:473}], reserve:50 },
      finished: [{id:2, nick:'Bo', place:2, payout:0}],
      payouts: () => [{place:1, amount:50}],
    });
    const winners = [{id:1, nick:'Ana', place:1, prize:50}];
    for (let attempt=0; attempt<2; attempt++) {
      saveFinalStandings(db, r, { winners });
      const result = finalStandings(db, event(db));
      assert.deepEqual(result.players.map(p => p.payout), [527,473]);
      assert.deepEqual(result.payouts, [{place:1,amount:527},{place:2,amount:473}]);
    }
    assert.equal(winners[0].prize, 50, 'presentation must not increase the actual title credit');
    db.exec("UPDATE tournaments SET run_id='next' WHERE id='cup'");
    assert.equal(finalStandings(db, event(db)), null);
  } finally { db.close(); }
});

test('mystery standings include drawn envelopes and the undrawn remainder for this run', () => {
  const db = fixture({ mode: 'MYSTERY', award_run: 'run-a', start_at: '2027-01-01T00:00:00.000Z' });
  try {
    db.prepare("INSERT INTO transactions(user_id,kind,amount,currency,tournament_id,reference,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(1, 'mystery_bounty', 6000, 'PLAY', 'cup', 'bounty:cup:table:10:1:2027-01-01T00:00:00.000Z#run-a', '2027-01-01T00:01:00.000Z');
    db.prepare("INSERT INTO transactions(user_id,kind,amount,currency,tournament_id,reference,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(1, 'mystery_bounty', 2000, 'PLAY', 'cup', 'mystery-remainder:cup:2027-01-01T00:00:00.000Z#run-a', '2027-01-01T00:02:00.000Z');
    db.prepare("INSERT INTO transactions(user_id,kind,amount,currency,tournament_id,reference,created_at) VALUES(?,?,?,?,?,?,?)")
      .run(1, 'mystery_bounty', 9000, 'PLAY', 'cup', 'bounty:cup:table:10:1:2026-12-31T00:00:00.000Z', '2026-12-31T00:01:00.000Z');
    db.exec("UPDATE tournaments SET payout_curve='gg', award_run='run-a', start_at='2027-01-01T00:00:00.000Z'");
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 100000, place: 1 }] });
    assert.equal(finalStandings(db, event(db)).players[0].payout, 100000);
    assert.equal(finalStandings(db, event(db)).players[0].bounty, 8000);
  } finally { db.close(); }
});

test('funded Mystery credits match only the current run prefix in saved and live standings', () => {
  const db = fixture({ mode: 'MYSTERY' });
  try {
    const start = '2027-01-01T10:00:00Z';
    db.prepare("UPDATE tournaments SET award_run='edition', start_at=?").run(start);
    const award = db.prepare("INSERT INTO transactions(user_id,kind,amount,currency,tournament_id,reference) VALUES(1,'mystery_bounty',?,'PLAY','cup',?)");
    award.run(7800, `bounty:cup@${start}#edition:draw:1`);
    award.run(4000, `bounty:cup@${start}#edition2:draw:1`);
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 10000, place: 1 }] });
    const saved = JSON.parse(db.prepare('SELECT result FROM tournament_final_standings').get().result);
    assert.equal(saved.players[0].bounty, 7800);
    assert.equal(finalStandings(db, event(db)).players[0].bounty, 7800);
  } finally { db.close(); }
});

test('PKO credits follow the GG run when SQLite time differs from the scheduled clock', () => {
  const db = fixture({ mode: 'BOUNTY' });
  try {
    const start = '2027-01-01T10:05:00.000Z';
    db.prepare("UPDATE tournaments SET payout_curve='gg', start_at=?").run(start);
    const insert = db.prepare("INSERT INTO transactions(user_id,kind,amount,currency,tournament_id,reference,created_at) VALUES(1,?,?,'PLAY','cup',?,?)");
    insert.run('bounty', 250, 'pko:cup:2:1:'+start, '2027-01-01 10:00:00');
    insert.run('pko_winner_bounty', 750, 'winner-head:cup:'+start, '2027-01-01 10:00:01');
    insert.run('bounty', 400, 'pko:cup:2:1:2026-12-31T10:05:00.000Z', '2027-01-01 10:08:00');
    complete(db);
    saveFinalStandings(db, room(), { winners: [{ id: 1, nick: 'Ana', prize: 500, place: 1 }] });
    assert.equal(finalStandings(db, event(db)).players[0].bounty, 1000);
  } finally { db.close(); }
});
