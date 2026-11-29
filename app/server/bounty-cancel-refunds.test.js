import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// A bounty event cancelled mid-run: the regular part of every unspent entry comes back,
// bounty cash already won stands, and the unpaid bounty reserve is shared out so the
// event pays out exactly what it took in.
async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'bounty-cancel-'));
  process.env.GGPOKER_DATA = dir;
  const mod = await import('./db.js');
  const { bountyLedger } = await import('./funded-bounties.js');
  return { ...mod, ledger: bountyLedger(mod.db), dir };
}

function event(db, mode, id) {
  const row = db.prepare('SELECT * FROM tournaments LIMIT 1').get();
  db.prepare('UPDATE tournaments SET entrants=0 WHERE id=?').run(row.id);
  return { ...row, id: row.id, name: `${mode} ${id}`, buyin: 100, fee: 0, mode, bounty: 50 };
}

const balanceOf = (db, u) => db.prepare('SELECT balance FROM users WHERE id=?').get(u.id).balance;

test('mid-event cancel of a bounty event nets refunds of bounties already won', async () => {
  const s = await setup();
  const { db, ledger, registerTournamentEntry, recordTournamentPrize, refundTournamentEntries } = s;
  try {
    const users = db.prepare('SELECT id, balance FROM users WHERE balance >= 200 ORDER BY id LIMIT 2').all();
    const [a, b] = users;
    for (const tmode of ['BOUNTY', 'MYSTERY']) {
      const t = event(db, tmode, 1);
      db.prepare('DELETE FROM bounty_heads WHERE event=?').run(t.id);
      db.prepare('DELETE FROM bounty_cash WHERE event=?').run(t.id);
      db.prepare('DELETE FROM bounty_draws WHERE event=?').run(t.id);
      const before = users.map(u => balanceOf(db, u));
      for (const u of users) { registerTournamentEntry(u.id, t, `e-${tmode}-${u.id}`); ledger.enter(t, u.id); }
      const pay = (id, n, source) => recordTournamentPrize(id, t.id, 'bounty', n, 'Bounty', `bounty:${t.id}:${tmode}:${source}:${id}`);
      ledger.knockout(t, b.id, [{ id: a.id, amount: 1 }], { closed: true, left: 1, places: 1 }, pay);
      const won = db.prepare('SELECT COALESCE(SUM(amount),0) n FROM bounty_cash WHERE event=?').get(t.id).n;
      if (tmode === 'BOUNTY') assert.equal(won, 25, 'half of the 50 head is paid as cash');
      else assert.ok(won > 0, 'an envelope was drawn');

      const cancel = (list) => ledger.cancel(t, list);
      assert.equal(refundTournamentEntries(t, 'Cancelled', { bounty: cancel }), 2);
      assert.equal(refundTournamentEntries(t, 'Cancelled', { bounty: cancel }), 0, 'a repeat cancel pays nothing');
      const out = users.reduce((n, u, i) => n + balanceOf(db, u) - (before[i] - 100), 0);
      assert.equal(out, 200, `${tmode}: refunds plus bounty cash equal the buy-ins taken`);
      if (tmode === 'BOUNTY') {
        assert.equal(balanceOf(db, a) - before[0], 50, 'A paid 100, won 25 cash, gets 50 regular + 75 head back');
        assert.equal(balanceOf(db, b) - before[1], -50, 'B gets only the regular part back');
      }
      let paid = 0;
      ledger.finish(t, a.id, () => { paid += 1; });
      assert.equal(paid, 0, 'nothing is left in the reserve for a champion');
      assert.deepEqual(ledger.remaining(t), [], 'no envelopes remain');
    }
  } finally { s.db.close(); rmSync(s.dir, { recursive: true, force: true }); }
});
