import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MYSTERY_BATTLE_ENVELOPES } from './mystery-battle-runtime.js';

const events = JSON.parse(readFileSync(new URL('./fixtures/rotation-20261129.json', import.meta.url)));
events.push(JSON.parse(readFileSync(new URL('./fixtures/scheduled-flip-20261201.json', import.meta.url))));
events.push(JSON.parse(readFileSync(new URL('./fixtures/scheduled-flip-later-bonuses-20261201.json', import.meta.url))));
const rulesets = ['play_flip_go', 'play_mystery_battle', 'play_target_satellite'];

// The hand tests establish entitlement. This boundary checks that applying those
// entitlements (twice, as on retry) credits the intended wallet exactly once.
test('saved rotation settlements post to the right wallets and survive retry', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rotation-wallet-'));
  process.env.GGPOKER_DATA = dir;
  const {db, registerTournamentEntry, recordTournamentPrize, awardSatelliteTicket, payBattleEnvelope} = await import('./db.js');
  try {
    const wallets = new Map();
    for (const [i, {id, ledger, envelopes, ruleset}] of events.entries()) {
      const event = {id, name:id, buyin:100, fee:0, ruleset:ruleset??rulesets[i]};
      const expected = new Map();
      for (const entry of ledger.filter(r => r.kind === 'tourney_buyin')) {
        const player = entry.user_id;
        if (!wallets.has(player)) {
          const row = db.prepare("INSERT INTO users(login,nick,password,balance) VALUES(?,?,'',100000) RETURNING id").get('fixture-'+player, 'Bot '+player);
          wallets.set(player,row.id);
        }
        const uid = wallets.get(player);
        const before = db.prepare('SELECT play_chips,tickets,balance FROM users WHERE id=?').get(uid);
        expected.set(uid,{play_chips:before.play_chips,tickets:before.tickets,balance:before.balance+entry.amount*100});
        registerTournamentEntry(uid,event,entry.reference.slice('entry:'.length));
      }
      const awards = ledger.filter(r => r.kind !== 'tourney_buyin' && r.kind !== 'bot_entry_grant');
      for (const r of awards) {
        const wallet = expected.get(wallets.get(r.user_id));
        if (r.currency === 'PLAY') wallet.balance += r.amount*100;
        if (r.currency === 'TICKET') wallet.tickets += r.amount;
      }
      for (let attempt = 0; attempt < 2; attempt++) {
        const remainingDraws = MYSTERY_BATTLE_ENVELOPES.map((_,j)=>j);
        for (const e of envelopes) {
          const reference = 'mbr:'+id+':'+e.busted;
          const shares = awards.filter(r=>r.reference===reference).map(r=>({winnerId:wallets.get(r.user_id)}));
          const pick = remainingDraws.indexOf(e.draw);
          assert.notEqual(pick,-1);
          remainingDraws.splice(pick,1);
          payBattleEnvelope(id,e.hand,e.busted,shares,MYSTERY_BATTLE_ENVELOPES,()=>pick);
        }
        for (const r of awards) {
          const uid = wallets.get(r.user_id);
          if (r.kind === 'satellite_win') awardSatelliteTicket(uid,id,'Qualification');
          else if (r.kind !== 'mystery_bounty' && r.currency === 'PLAY') recordTournamentPrize(uid,id,r.kind,r.amount,'Placement');
        }
      }
      for (const [uid,wallet] of expected)
        assert.deepEqual({...db.prepare('SELECT play_chips,tickets,balance FROM users WHERE id=?').get(uid)},wallet,id+' player '+uid);
      const receipts = db.prepare("SELECT user_id,kind,currency,amount,reference FROM transactions WHERE tournament_id=? AND kind!='tourney_buyin'").all(id);
      const tuple = r => JSON.stringify([r.user_id,r.kind,r.currency,r.amount,r.reference]);
      assert.deepEqual(receipts.map(tuple).sort(),awards.map(r=>tuple({...r,user_id:wallets.get(r.user_id)})).sort(),id);
    }
  } finally {
    db.close();
    rmSync(dir,{recursive:true,force:true});
  }
});
