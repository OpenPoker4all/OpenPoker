// SPDX-License-Identifier: AGPL-3.0-only
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bountyLedger } from './funded-bounties.js';

test('cancelling after an ICM share returns only the outstanding bounty to the deal recipient', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pko-deal-'));
  process.env.GGPOKER_DATA = dir;
  const {db, registerTournamentEntry, recordTournamentPrize, refundTournamentEntries} = await import('./db.js');
  try {
    const ledger = bountyLedger(db);
    const t = {...db.prepare('SELECT * FROM tournaments LIMIT 1').get(), buyin:100, fee:0, bounty:40, mode:'BOUNTY'};
    const [a,b] = db.prepare('SELECT id,balance FROM users WHERE balance>=100 ORDER BY id LIMIT 2').all();
    for (const u of [a,b]) registerTournamentEntry(u.id,t,'entry-'+u.id,()=>ledger.enter(t,u.id));
    recordTournamentPrize(a.id,t.id,'tourney_payout',60,'Deal','deal:fixture:'+a.id);
    const cancel = () => refundTournamentEntries(t,'Cancelled',{bounty:ids=>ledger.cancel(t,ids)});
    assert.equal(cancel(),2);
    assert.equal(cancel(),0);
    const refund = db.prepare("SELECT SUM(amount) n FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_refund'");
    assert.equal(refund.get(t.id,a.id).n,40);
    assert.equal(refund.get(t.id,b.id).n,100);
    ledger.finish(t,a.id,()=>assert.fail('no bounty remains after cancellation'));
  } finally { db.close(); rmSync(dir,{recursive:true,force:true}); }
});
