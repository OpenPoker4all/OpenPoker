import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// An entrant the room could not seat gets the whole buy-in back. Their bounty stake must
// leave the reserve with it, or the champion is later paid the same money a second time.
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'dangro-test-unseated-'));
  process.env.GGPOKER_DATA = dir;
  const mod = await import('./db.js');
  const { bountyLedger } = await import('./funded-bounties.js');
  return { ...mod, ledger: bountyLedger(mod.db), dir };
}

const balanceOf = (db, id) => db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance;

test('an unseated refund removes the entrant stake from the bounty reserve exactly once, and only an untouched stake', async () => {
  const s = await setup();
  const { db, ledger, registerTournamentEntry, recordTournamentPrize, refundTournamentEntry } = s;
  try {
    const ids = db.prepare('SELECT id FROM users WHERE balance >= 200 ORDER BY id LIMIT 3').all().map(u => u.id);
    assert.equal(ids.length, 3);
    const events = db.prepare('SELECT * FROM tournaments WHERE COALESCE(play_money, 0) = 0 ORDER BY id LIMIT 2').all();
    assert.equal(events.length, 2, 'one seeded event per bounty mode');
    for (const [i, mode] of ['BOUNTY', 'MYSTERY'].entries()) {
      const row = events[i];
      db.prepare('UPDATE tournaments SET entrants=0 WHERE id=?').run(row.id);
      const t = { ...row, name: `${mode} unseated`, buyin: 100, fee: 0, mode, bounty: 50 };
      for (const table of ['bounty_heads', 'bounty_cash', 'bounty_draws']) db.prepare(`DELETE FROM ${table} WHERE event=?`).run(t.id);
      const [a, b, c] = ids;
      const before = ids.map(id => balanceOf(db, id));
      for (const id of ids) { registerTournamentEntry(id, t, `e-unseated-${mode}-${id}`); ledger.enter(t, id); }

      const withdraw = id => ledger.withdraw(t, id);
      refundTournamentEntry(c, t, { bounty: withdraw });
      assert.equal(balanceOf(db, c), before[2], `${mode}: the unseated entrant gets the whole buy-in back`);
      assert.throws(() => refundTournamentEntry(c, t, { bounty: withdraw }), /receipt/i, 'a second refund is refused');
      assert.equal(balanceOf(db, c), before[2]);

      const pay = (id, n, source) => recordTournamentPrize(id, t.id, 'bounty', n, 'Bounty', `bounty:${t.id}:${mode}:${source}:${id}`);
      ledger.knockout(t, b, [{ id: a, amount: 1 }], { closed: true, left: 1, places: 1 }, pay);
      ledger.finish(t, a, pay);
      const paid = db.prepare('SELECT COALESCE(SUM(amount),0) n FROM bounty_cash WHERE event=?').get(t.id).n;
      assert.equal(paid, 100, `${mode}: bounty paid equals the two seated stakes, not three`);
      assert.equal(balanceOf(db, a) - before[0], -100 + 100, `${mode}: A wins every bounty dollar left`);
      assert.equal(balanceOf(db, b) - before[1], -100);
    }

    // withdraw refuses to drop a stake that already moved bounty money.
    const g = { id: 'withdraw-guard', name: 'guard', buyin: 100, fee: 0, mode: 'BOUNTY', bounty: 50 };
    ledger.enter(g, 1); ledger.enter(g, 2);
    ledger.knockout(g, 2, [{ id: 1, amount: 1 }], { closed: true, left: 1, places: 1 }, () => {});
    assert.throws(() => ledger.withdraw(g, 1), /bounty/i, 'a stake with a won head cannot be refunded whole');
    assert.throws(() => ledger.withdraw(g, 2), /bounty/i, 'a busted stake cannot be refunded whole');
    assert.equal(ledger.withdraw(g, 3), 0, 'an entrant with no stake withdraws nothing');
  } finally { s.db.close(); rmSync(s.dir, { recursive: true, force: true }); }
});
