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
