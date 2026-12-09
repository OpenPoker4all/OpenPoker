// An older-format tournament is cancelled after its finalists agreed a deal through the
// tournament controls. The agreed awards are paid as prizes first; the format's own entry
// refund then sees those finalists as paid and gives nobody their buy-in back on top.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('finalists paid their agreed deal awards are not also refunded their entries', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'legacy-deal-'));
  process.env.GGPOKER_DATA = dir;
  const { db, registerTournamentEntry, recordTournamentPrize, refundTournamentEntries } = await import('./db.js');
  try {
    const t = { ...db.prepare('SELECT * FROM tournaments LIMIT 1').get(), buyin: 1000, fee: 0, bounty: 0, mode: 'STANDARD' };
    const [a, b] = db.prepare('SELECT id FROM users WHERE balance>=1000 ORDER BY id LIMIT 2').all();
    for (const u of [a, b]) registerTournamentEntry(u.id, t, 'entry-' + u.id);
    const awards = [{ id: a.id, amount: 1800 }, { id: b.id, amount: 200 }];
    for (const award of awards) recordTournamentPrize(award.id, t.id, 'tourney_payout', award.amount, 'Deal', `deal-cancel:${t.id}:${award.id}`);
    // Paying the same award again (a retried cancel) writes nothing more.
    assert.equal(recordTournamentPrize(a.id, t.id, 'tourney_payout', 1800, 'Deal', `deal-cancel:${t.id}:${a.id}`), false);

    assert.equal(refundTournamentEntries(t, 'Cancelled'), 0, 'nobody is refunded an entry on top of the deal');
    const paid = db.prepare("SELECT COALESCE(SUM(amount),0) n FROM transactions WHERE tournament_id=? AND user_id=? AND kind IN ('tourney_payout','tourney_refund')");
    assert.equal(paid.get(t.id, a.id).n, 1800);
    assert.equal(paid.get(t.id, b.id).n, 200);
  } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
});
