// A Final Phase qualifier has no buy-in receipt in the final, so their prize had no reference
// and no duplicate guard: paying the same finish again after a crash credited it twice.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('a prize for a player with no entry receipt is credited once per run', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'final-prize-'));
  process.env.GGPOKER_DATA = dir;
  const { db, recordTournamentPrize } = await import('./db.js');
  try {
    const t = db.prepare('SELECT * FROM tournaments LIMIT 1').get();
    const [a, b] = db.prepare('SELECT id FROM users ORDER BY id LIMIT 2').all();
    const paid = db.prepare("SELECT COUNT(*) n, COALESCE(SUM(amount),0) total FROM transactions WHERE tournament_id=? AND user_id=? AND kind IN ('tourney_payout','tourney_win')");
    const memo = 'Final — finished 3rd';

    recordTournamentPrize(a.id, t.id, 'tourney_payout', 17_500, memo);
    recordTournamentPrize(a.id, t.id, 'tourney_payout', 17_500, memo); // the same finish, paid again after a restart
    assert.deepEqual({ ...paid.get(t.id, a.id) }, { n: 1, total: 17_500 }, 'one credit, not two');
    assert.ok(db.prepare("SELECT reference FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_payout'").get(t.id, a.id).reference,
      'the credit carries a reference a retry can be checked against');

    recordTournamentPrize(b.id, t.id, 'tourney_win', 32_500, 'Final — winner');
    assert.deepEqual({ ...paid.get(t.id, b.id) }, { n: 1, total: 32_500 }, 'another player in the same run is paid normally');

    // The next run of a recurring event is a different run: the same player is paid again there.
    db.prepare("UPDATE tournaments SET start_at=datetime(start_at,'+7 days') WHERE id=?").run(t.id);
    recordTournamentPrize(a.id, t.id, 'tourney_payout', 9_000, memo);
    assert.deepEqual({ ...paid.get(t.id, a.id) }, { n: 2, total: 26_500 });
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
