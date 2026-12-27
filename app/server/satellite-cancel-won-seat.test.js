// Cancelling a running satellite: a player who already won a seat keeps the seat and is not
// refunded as well. A ticket from a satellite with no bound target buys nothing, so its winner
// still gets the entry back.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'sat-cancel-'));
process.env.GGPOKER_DATA = dir;
const mod = await import('./db.js');
const { db } = mod;
test.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

const START_BALANCE = 100_000;
const BUY_IN = 100 * 100; // 100 PLAY in wallet-balance units (PLAY x100)
let serial = 0;

const byId = (id) => db.prepare('SELECT * FROM tournaments WHERE id=?').get(id);
const balance = (uid) => db.prepare('SELECT balance FROM users WHERE id=?').get(uid).balance;

function event({ mode = 'STANDARD', ruleset = '', ticket = '', target = null } = {}) {
  serial += 1;
  const id = `sat-cancel-${serial}`;
  db.prepare(`INSERT INTO tournaments(id,name,game,format,mode,ruleset,ticket,target_tournament_id,start_at,late_reg,max_players,starting_stack,
    blind_speed,buyin,fee,gtd,play_money,enabled,status) VALUES(?,?,'holdem','NLH',?,?,?,?,?,0,60,1000,1,100,0,0,1,1,'registering')`)
    .run(id, id, mode, ruleset, ticket, target, new Date(Date.now() + 3_600_000).toISOString());
  return id;
}

function player() {
  serial += 1;
  return db.prepare("INSERT INTO users(login,nick,password,balance) VALUES(?,?,'',?) RETURNING id")
    .get(`sat-${serial}`, `Sat ${serial}`, START_BALANCE).id;
}

/** Two players enter, one qualifies and leaves the table, then the running event is cancelled. */
function cancelAfterOneSeat(target) {
  const id = event({ mode: 'SATELLITE', ruleset: 'play_target_satellite', ticket: 'target_stack:1800', target });
  const [winner, other] = [player(), player()];
  for (const uid of [winner, other]) mod.registerTournamentEntry(uid, byId(id), `entry-${id}-${uid}`);
  assert.equal(balance(winner), START_BALANCE - BUY_IN);
  db.prepare("UPDATE tournaments SET status='running' WHERE id=?").run(id);
  const award = mod.awardSatelliteTicket(winner, id, 'Target-stack qualification');
  db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(id, winner);
  mod.refundTournamentEntries(byId(id));
  mod.refundTournamentEntries(byId(id));
  return { winner, other, award };
}

test('a player who won a seat in the bound target keeps the seat and is not refunded too', () => {
  const target = event();
  const { winner, other, award } = cancelAfterOneSeat(target);
  assert.equal(award.target.status, 'registered');
  assert.ok(db.prepare('SELECT 1 FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(target, winner), 'the seat stays');
  assert.equal(balance(winner), START_BALANCE - BUY_IN, 'no refund on top of the seat');
  assert.equal(balance(other), START_BALANCE, 'a player still in is refunded in full, once');
});

for (const [name, target] of [['no target', null], ['a target-stack label as target', 'target_stack:1800']]) {
  test(`with ${name}, the winner's ticket buys nothing, so the entry is refunded`, () => {
    const { winner, other, award } = cancelAfterOneSeat(target);
    assert.equal(award.target.status, 'unbound');
    assert.equal(balance(winner), START_BALANCE);
    assert.equal(balance(other), START_BALANCE);
  });
}

// "$25 Step to Sunday Major" and its siblings repeat daily under one ID.
test('winning the same daily house satellite again gives another ticket; one win gives one', () => {
  const target = event();
  const id = event({ mode: 'SATELLITE', target });
  db.prepare("UPDATE tournaments SET play_money=0 WHERE id IN (?,?)").run(id, target);
  const uid = player();
  const tickets = () => db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='satellite_win' AND tournament_id=?").get(uid, id).n;
  const win = (day) => {
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() + day * 86_400_000).toISOString(), id);
    mod.registerTournamentEntry(uid, byId(id), `entry-day-${day}`);
    const first = mod.awardSatelliteTicket(uid, id, 'Satellite ticket');
    mod.awardSatelliteTicket(uid, id, 'Satellite ticket');
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(id, uid);
    return first;
  };
  assert.equal(win(1).target.status, 'registered');
  assert.equal(tickets(), 1);
  win(2);
  assert.equal(tickets(), 2, 'the second day pays too');
  assert.equal(db.prepare('SELECT tickets FROM users WHERE id=?').get(uid).tickets, 1, 'one seat used, one ticket waiting');
});

test('a win recorded before runs were named is not paid again under the new name', () => {
  const target = event();
  const id = event({ mode: 'SATELLITE', target });
  const uid = player();
  mod.registerTournamentEntry(uid, byId(id), 'entry-before');
  db.prepare(`INSERT INTO transactions(user_id,kind,currency,amount,balance_after,memo,session_id,reference,tournament_id)
    VALUES(?,'satellite_win','TICKET',1,1,'Satellite ticket','entry-before',?,?)`).run(uid, `satellite:ticket:${id}`, id);
  db.prepare('UPDATE users SET tickets=1 WHERE id=?').run(uid);
  mod.awardSatelliteTicket(uid, id, 'Satellite ticket');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM transactions WHERE user_id=? AND kind='satellite_win'").get(uid).n, 1);
});

test('a rotation slot runs once and keeps its original ticket reference', () => {
  const id = event({ mode: 'SATELLITE', target: event() });
  db.exec('CREATE TABLE IF NOT EXISTS play_rotation_slots(id TEXT PRIMARY KEY)');
  const columns = db.prepare('PRAGMA table_info(play_rotation_slots)').all().filter((c) => c.name !== 'id' && c.notnull && c.dflt_value == null);
  db.prepare(`INSERT INTO play_rotation_slots(id${columns.map((c) => `,${c.name}`).join('')}) VALUES(?${',1'.repeat(columns.length)})`).run(id);
  const uid = player();
  mod.registerTournamentEntry(uid, byId(id), 'entry-slot');
  mod.awardSatelliteTicket(uid, id, 'Satellite ticket');
  assert.equal(db.prepare("SELECT reference FROM transactions WHERE user_id=? AND kind='satellite_win'").get(uid).reference, `satellite:ticket:${id}`);
});
