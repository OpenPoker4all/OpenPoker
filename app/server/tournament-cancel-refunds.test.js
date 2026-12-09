import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Cancelling mid-event: every unspent entry (still in, or busted out of the money)
// gets its paid price back once; an entry that already cashed keeps its prize instead.
test('a mid-event cancel refunds unspent entries once and never an entry that cashed', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'cancel-refunds-'));
  process.env.GGPOKER_DATA = dir;
  const { db, registerTournamentEntry, recordTournamentPrize, refundTournamentEntries } = await import('./db.js');
  try {
    const [cashed, busted, seated] = db.prepare('SELECT id, balance FROM users WHERE balance >= 200 ORDER BY id LIMIT 3').all();
    assert.ok(seated, 'three funded fixture users');
    const t = { ...db.prepare('SELECT * FROM tournaments LIMIT 1').get(), buyin: 175, fee: 25 };
    db.prepare('UPDATE tournaments SET entrants=0 WHERE id=?').run(t.id);
    const balance = (u) => db.prepare('SELECT balance FROM users WHERE id=?').get(u.id).balance;
    for (const u of [cashed, busted, seated]) registerTournamentEntry(u.id, t, `entry-${u.id}`);
    // Seat-taking and busting remove the registration row; the award slot stays.
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id IN (?,?)').run(t.id, cashed.id, busted.id);
    recordTournamentPrize(cashed.id, t.id, 'tourney_payout', 500, '2nd');
    recordTournamentPrize(busted.id, t.id, 'tourney_payout', 0, '9th');

    assert.equal(refundTournamentEntries(t), 2);
    assert.equal(refundTournamentEntries(t), 0, 'a repeat cancel pays nothing');
    assert.equal(balance(cashed), cashed.balance - 200 + 500, 'cashed entry keeps its prize, no refund');
    assert.equal(balance(busted), busted.balance, 'busted out of the money: refunded');
    assert.equal(balance(seated), seated.balance, 'still in: refunded');
    assert.equal(db.prepare('SELECT entrants FROM tournaments WHERE id=?').get(t.id).entrants, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_regs WHERE tournament_id=?').get(t.id).n, 0);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL').get(t.id).n, 0);
    registerTournamentEntry(seated.id, t, 'second-run');
    recordTournamentPrize(seated.id, t.id, 'tourney_payout', 90, 'ICM deal', 'deal:test:vote:' + seated.id);
    assert.equal(refundTournamentEntries(t), 0, 'the deal credit settles this entry');
    assert.equal(balance(seated), seated.balance - 200 + 90);
    registerTournamentEntry(seated.id, t, 'third-run');
    assert.equal(refundTournamentEntries(t), 1, 'the old deal does not settle a new entry');
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
