// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { rmSync } from 'node:fs';
import { startServer } from './test-helpers.js';
import { bountyLedger } from './funded-bounties.js';

async function fixture(fn) {
  let srv = await startServer();
  const dataDir = srv.dataDir;
  const db = new DatabaseSync(join(dataDir, 'ggpoker.db'));
  db.exec('PRAGMA busy_timeout = 5000');
  try {
    await srv.stop();
    const t = db.prepare("SELECT * FROM tournaments WHERE mode='BOUNTY' LIMIT 1").get();
    const ledger = bountyLedger(db);
    await fn(db, t, ledger, async () => { srv = await startServer({dataDir}); await srv.stop(); });
  } finally { db.close(); rmSync(dataDir,{recursive:true,force:true}); }
}

test('advancing a house run drops old heads, draws and awards before taking new stakes', () =>
  fixture((db,t,ledger) => {
    t.mode = 'MYSTERY';
    ledger.enter(t,1); ledger.enter(t,2);
    ledger.open(t,1); ledger.finish(t,1,()=>{});
    db.prepare("UPDATE tournaments SET status='registering', start_at=datetime(start_at,'+1 day') WHERE id=?").run(t.id);
    ledger.enter(t,1);
    assert.ok(ledger.withdraw(t,1)>0);
    ledger.enter(t,1); ledger.enter(t,2);
    assert.equal(ledger.open(t,1).length,1);
    let cash = 0;
    ledger.finish(t,1,(_,n)=>{ cash += n; });
    assert.ok(cash>0);
  }));

test('startup restores a generic funded Mystery reserve from paid receipt stakes only, just once', () =>
  fixture(async (db,t,ledger,restart) => {
    const ids = db.prepare('SELECT id FROM users ORDER BY id LIMIT 3').all().map(r=>r.id);
    const [alive,out,refunded] = ids;
    t.mode = 'MYSTERY';
    db.prepare("UPDATE tournaments SET status='running',mode='MYSTERY',ruleset='',owner_id=?,buyin=100,bounty=50 WHERE id=?").run(alive,t.id);
    for (const id of ids) db.prepare('INSERT OR REPLACE INTO tourney_award_entries(tournament_id,user_id,entry_id,entry_count) VALUES(?,?,?,?)')
      .run(t.id,id,id===refunded?null:'entry-'+id,id===alive?2:1);
    db.prepare('INSERT OR REPLACE INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(t.id,alive,'entry-'+alive);
    await restart();
    assert.deepEqual(db.prepare('SELECT user,stake,head,busted FROM bounty_heads WHERE event=? ORDER BY user').all(t.id).map(row=>({...row})), [
      {user:alive,stake:100,head:0,busted:0},
      {user:out,stake:50,head:0,busted:1},
    ]);
    assert.equal(ledger.head(t,out),0);
    assert.equal(ledger.head(t,refunded),0);
    await restart();
    let cash = 0;
    ledger.finish(t,alive,(_,n)=>{ cash += n; });
    assert.equal(cash,150);
  }));

for (const ruleset of ['play_mystery_battle','play_short_deck_pko']) {
  test(`server restart leaves the ${ruleset} fixed-format bounty ledger untouched`, () =>
    fixture(async (db, t, ledger, restart) => {
      const user = db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get().id;
      db.prepare("UPDATE tournaments SET status='running',mode='MYSTERY',ruleset=?,owner_id=?,buyin=100,bounty=50 WHERE id=?").run(ruleset,user,t.id);
      db.prepare('INSERT OR REPLACE INTO tourney_award_entries(tournament_id,user_id,entry_id) VALUES(?,?,?)').run(t.id,user,'entry-'+t.id);
      for (let attempt = 0; attempt < 2; attempt++) {
        await restart();
        assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_heads WHERE event=?').get(t.id).n,0,
          `${ruleset} keeps its own ledger across actual server restarts`);
      }
    }));
}

for (const reopen of ['registering', 'running']) {
  test(`reopening a cancelled bounty event to ${reopen} with the same start retires the old ledger`, () =>
    fixture((db,t,ledger) => {
      t.buyin = 100; t.bounty = 50;
      db.prepare('UPDATE tournaments SET buyin=100,bounty=50 WHERE id=?').run(t.id);
      ledger.enter(t,1);
      ledger.cancel(t,[1]);
      db.prepare("UPDATE tournaments SET status='cancelled' WHERE id=?").run(t.id);
      db.prepare('UPDATE tournaments SET status=? WHERE id=?').run(reopen,t.id);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_heads WHERE event=?').get(t.id).n,0);
      assert.equal(db.prepare('SELECT COUNT(*) n FROM bounty_cash WHERE event=?').get(t.id).n,0);
      ledger.enter(t,1);
      assert.equal(ledger.head(t,1),50,'the new run takes a fresh stake');
    }));
}
