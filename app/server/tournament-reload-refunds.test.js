import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Cancelling must return every paid entry, rebuy and add-on exactly once, except
// for a player who cashed: that player keeps the prize and gets nothing back.
test('a cancel refunds every re-entry, rebuy and add-on once and resets the reload pool', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dangro-test-reload-refunds-'));
  process.env.GGPOKER_DATA = dir;
  const { db, registerTournamentEntry, buyTournamentReload, recordTournamentPrize, refundTournamentEntries } = await import('./db.js');
  try {
    const [hero, cashed] = db.prepare('SELECT id, balance FROM users WHERE balance >= 500 ORDER BY id LIMIT 2').all();
    assert.ok(cashed, 'two funded fixture users');
    const t = { ...db.prepare('SELECT * FROM tournaments LIMIT 1').get(), buyin: 90, fee: 10 };
    db.prepare('UPDATE tournaments SET entrants=0, reload_pool=0 WHERE id=?').run(t.id);
    const balance = (u) => db.prepare('SELECT balance FROM users WHERE id=?').get(u.id).balance;

    registerTournamentEntry(hero.id, t, 'hero-1');
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id, hero.id); // busted
    registerTournamentEntry(hero.id, t, 'hero-2'); // re-entry
    assert.equal(buyTournamentReload(hero.id, t, 'rebuy', 'r1', { price: 40, chips: 1000 }, () => {}), true);
    assert.equal(buyTournamentReload(hero.id, t, 'addon', 'a1', { price: 60, chips: 1500 }, () => {}), true);

    registerTournamentEntry(cashed.id, t, 'cashed-1');
    buyTournamentReload(cashed.id, t, 'rebuy', 'r1', { price: 40, chips: 1000 }, () => {});
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id, cashed.id);
    recordTournamentPrize(cashed.id, t.id, 'tourney_payout', 700, '1st');

    assert.equal(balance(hero), hero.balance - 300);
    refundTournamentEntries(t);
    assert.equal(refundTournamentEntries(t), 0, 'a repeat cancel pays nothing');
    assert.equal(balance(hero), hero.balance, 'both bullets, the rebuy and the add-on come back');
    assert.equal(balance(cashed), cashed.balance - 140 + 700, 'a cashed player keeps the prize and gets no refund');
    assert.equal(db.prepare('SELECT reload_pool FROM tournaments WHERE id=?').get(t.id).reload_pool, 0);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
