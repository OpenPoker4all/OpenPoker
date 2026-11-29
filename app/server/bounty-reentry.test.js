// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bountyLedger } from './funded-bounties.js';
import { prizePoolOf } from './tournament.js';

test('two knockouts of a re-entrant, a reload and cancellation conserve every chip', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pko-reentry-'));
  process.env.GGPOKER_DATA = dir;
  const {db, registerTournamentEntry, buyTournamentReload, recordTournamentPrize, refundTournamentEntries} = await import('./db.js');
  try {
    const ledger = bountyLedger(db);
    const t = {...db.prepare('SELECT * FROM tournaments LIMIT 1').get(), buyin:100, fee:0, bounty:50, mode:'BOUNTY'};
    const [a,b] = db.prepare('SELECT id,balance FROM users WHERE balance>=250 ORDER BY id LIMIT 2').all();
    const enter = (u, key, count = 1) => registerTournamentEntry(u.id,t,key,()=>ledger.enter(t,u.id,count));
    const ko = () => ledger.knockout(t,b.id,[{id:a.id,amount:1}],{closed:false},(id,n,source)=>
      recordTournamentPrize(id,t.id,'bounty',n,'KO','ko:'+source));
    enter(a,'a1'); enter(b,'b1'); ko();
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(t.id,b.id);
    enter(b,'b2',2); ko();
    buyTournamentReload(a.id,t,'rebuy','r1',{price:40,chips:100},()=>{});
    const {entries} = db.prepare('SELECT SUM(entry_count) entries FROM tourney_award_entries WHERE tournament_id=? AND entry_id IS NOT NULL').get(t.id);
    const {reload_pool} = db.prepare('SELECT reload_pool FROM tournaments WHERE id=?').get(t.id);
    const pool = gtd => prizePoolOf({...t,entrants:entries,reload_pool,gtd});
    assert.equal(pool(0),190);
    assert.equal(pool(250),250);
    assert.equal(ledger.head(t,a.id),100); // 150 funded, 50 already paid.
    const cancel = () => refundTournamentEntries(t,'cancel',{bounty: ids=>ledger.cancel(t,ids)});
    assert.equal(cancel(),4);
    assert.equal(cancel(),0);
    assert.equal(db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND kind='tourney_refund'").get(t.id).n,290);
    for (const [u,delta] of [[a,100],[b,-100]])
      assert.equal(db.prepare('SELECT balance FROM users WHERE id=?').get(u.id).balance,u.balance+delta);
    ledger.finish(t,a.id,()=>assert.fail('no reserve remains'));
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
