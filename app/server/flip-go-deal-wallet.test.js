import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('failed second Go deal credit rolls back the receipt and both wallets; retry pays once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'flip-deal-wallet-'));
  process.env.GGPOKER_DATA = dir;
  const { db, settleGoDeal } = await import('./db.js');
  try {
    const event = 'deal-wallet-rollback';
    const players = db.prepare('SELECT id FROM users ORDER BY id LIMIT 2').all();
    assert.equal(players.length, 2);
    const offer = { awards: players.map(({id}, i) => ({id, amount: 125 - 50*i})) };
    const balances = () => players.map(({id}) => db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance);
    const credits = () => db.prepare('SELECT user_id, amount, currency FROM transactions WHERE tournament_id=? ORDER BY id').all(event)
      .map(row => [row.user_id, row.amount, row.currency]);
    const receipt = () => db.prepare('SELECT receipt FROM go_deals WHERE event=?').get(event);
    const before = balances();
    db.exec(`CREATE TEMP TRIGGER fail_second BEFORE INSERT ON transactions
      WHEN NEW.kind='tourney_deal' AND NEW.user_id=${players[1].id}
      BEGIN SELECT RAISE(ABORT,'second credit interrupted'); END`);
    assert.throws(() => settleGoDeal(event, offer), /second credit interrupted/);
    assert.deepEqual(balances(), before);
    assert.deepEqual(credits(), []);
    assert.equal(receipt(), undefined);

    db.exec('DROP TRIGGER fail_second');
    settleGoDeal(event, offer);
    settleGoDeal(event, offer);
    assert.deepEqual(JSON.parse(receipt().receipt), offer);
    assert.deepEqual(credits(), offer.awards.map(({id,amount}) => [id,amount,'PLAY']));
    assert.deepEqual(balances(), before.map((b,i) => b + 100*offer.awards[i].amount));
  } finally {
    db.close();
    rmSync(dir, {recursive:true, force:true});
  }
});
