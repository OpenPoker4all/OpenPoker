import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { buildPots } from './pots.js';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { startServer, sleep } from './test-helpers.js';

// The rotation seats bots in every PKO seat the players leave (play-rotation.js, pko bots: 9).
const ENTRANTS = 9;
const BOTS = ENTRANTS - 1;
const PRIZE_POOL = ENTRANTS * 50;
const CHIPS = ENTRANTS * 1000;

test('SuperAdmin regular Holdem PKO: one funded human and the scheduled bots reach settlement', { timeout: 260000 }, async () => {
  const srv = await startServer({ env: { DANGG_PLAY_ROTATION: '1', GGPOKER_FLIP_LIVE_ENABLED:'1', DANGG_PLAY_ROTATION_FORMATS: 'pko', GGPOKER_TOURNEY_SCHEDULER_MS: '50', NODE_OPTIONS: '--require=' + new URL('./fixtures/flip-integration-clock.cjs', import.meta.url).pathname } });
  const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
  try {
    const admin = await srv.login('admin', 'admin123');
    const human = (await srv.post('/api/auth/register',{body:{login:'pko_player',nick:'River',password:'fixture-only-123'}})).data.token;
    const humanUser = (await srv.get('/api/me', { token: human })).data.user;
    db.exec('PRAGMA busy_timeout=5000');
    db.prepare('UPDATE users SET balance=100000 WHERE id=?').run(humanUser.id);
    const id = 'play-rotation-pko-live-audit';
    const made = await srv.post('/api/admin/tournaments', { token: admin, body: { id, preset: 'play_holdem_pko', fill_with_bots: true, start_at: new Date(Date.now() + 3600000).toISOString() } });
    assert.equal(made.status, 200, JSON.stringify(made.data));
    const registered = await srv.post(`/api/tournaments/${id}/register`, { token: human });
    assert.equal(registered.status, 200, JSON.stringify(registered.data));
    const due = new Date(Date.now() - 60000).toISOString();
    db.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(due, id);
    db.prepare('UPDATE play_rotation_slots SET start_at=? WHERE id=?').run(due, id);
    const status = () => db.prepare('SELECT status FROM tournaments WHERE id=?').get(id)?.status;
    let sock;
    for (let i = 0; i < 200 && status() !== 'running'; i++) await sleep(50);
    const play = await srv.post(`/api/tournaments/${id}/play`, { token: human });
    assert.equal(play.status, 200, JSON.stringify({ response: play.data, status: status(), regs: db.prepare('SELECT * FROM tourney_regs WHERE tournament_id=?').all(id), tx: db.prepare('SELECT kind,amount,user_id FROM transactions WHERE tournament_id=?').all(id) }));
    const live = (await srv.get(`/api/tournaments/${id}`, { token: human })).data;
    const liveBots = live.players.filter(p => p.isBot);
    assert.equal(liveBots.length, BOTS, JSON.stringify(live.players));
    assert.deepEqual(liveBots.map(p => p.bounty), Array(BOTS).fill(50), 'scheduled bots show their funded bounty while the PKO runs');
    sock = srv.socket(human);
    await sock.opened;
    sock.send({ type: 'join_table', tableId: play.data.tableId });
    const acted = new Set();
    let stopActions = false;
    const actionLoop = (async () => {
      while (!stopActions && status() !== 'completed') {
        const msg = await sock.next(m => m.type === 'state', 3000).catch(() => null);
        const state = msg?.state;
        const mine = state?.players?.find(p => p.isMe);
        if (state && mine && state.actor === mine.id) {
          const key = `${state.handNo}:${state.turnNo}`;
          if (!acted.has(key)) { acted.add(key); sock.send({ type: 'action', tableId: play.data.tableId, action: state.currentBet > mine.bet ? 'call' : 'check', amount: 0, handNo: state.handNo, turnNo: state.turnNo }); }
        }
      }
    })();
    for (let i = 0; i < 4600 && status() !== 'completed'; i++) await sleep(50);
    stopActions = true;
    await actionLoop;
    if (sock) await sock.close();
    assert.equal(status(), 'completed');
    const hands = db.prepare('SELECT id,hand_id,hand_no,table_id,players,result,actions,meta FROM hands WHERE tournament_id=? ORDER BY id').all(id);
    const tx = db.prepare("SELECT user_id,kind,amount,currency,memo,reference FROM transactions WHERE tournament_id=? ORDER BY id").all(id);
    const bots = db.prepare("SELECT DISTINCT b.user_id FROM play_rotation_bots b JOIN transactions t ON t.user_id=b.user_id WHERE t.tournament_id=? AND t.kind='tourney_buyin' ORDER BY b.user_id").all(id).map(row => row.user_id);
    const bounties = tx.filter(row => row.kind === 'bounty');
    const prizes = tx.filter(row => ['tourney_win', 'tourney_payout'].includes(row.kind));
    assert.ok(acted.size>0,'normal account submitted actions over its socket');
    assert.ok(hands.length > 0, 'saved hands exist');
    assert.equal(bots.length, BOTS);
    assert.equal(tx.filter(row => row.kind === 'tourney_buyin' && bots.includes(row.user_id)).length, BOTS);
    assert.equal(bounties.reduce((n, row) => n + row.amount, 0), PRIZE_POOL);
    assert.equal(prizes.reduce((n, row) => n + row.amount, 0), PRIZE_POOL);
    const entrants=tx.filter(x=>x.kind==='tourney_buyin');
    assert.equal(entrants.length,ENTRANTS);
    assert.ok(entrants.every(x=>x.amount===-100));
    assert.ok(tx.every(x=>x.currency==='PLAY'));
    const heads=new Map(entrants.map(x=>[x.user_id,50]));
    const kills=[], expected=[],names={},handNo=new Map();
    for(const h of hands){
      // Each table numbers its own hands.
      handNo.set(h.table_id,(handNo.get(h.table_id)??0)+1);
      assert.equal(h.hand_no,handNo.get(h.table_id));
      const players=JSON.parse(h.players), result=JSON.parse(h.result);
      players.forEach(p=>{names[p.id]=p.nick});
      // Nine entrants play on more than one table until the final table, so a hand holds one table's chips.
      assert.ok(players.reduce((n,p)=>n+p.stack,0)<=CHIPS);
      const pots=buildPots(players.map(p=>({key:p.id,amount:p.totalBet,folded:p.folded}))).pots;
      for(const p of players.filter(p=>p.inHand&&p.stack===0&&heads.has(p.id))){
        const ix=pots.findLastIndex(pot=>pot.eligible.includes(p.id));
        const winners=result.winners.filter(w=>(w.potIndex??0)===ix && w.id!==p.id);
        assert.ok(winners.length);
        const head=heads.get(p.id);heads.delete(p.id);
        const distribute=n=>{
          const total=winners.reduce((v,w)=>v+w.amount,0);
          const parts=winners.map((w,i)=>({i,amount:Math.floor(n*w.amount/total),rem:n*w.amount%total}));
          const left=n-parts.reduce((v,x)=>v+x.amount,0);
          for(const x of [...parts].sort((a,b)=>b.rem-a.rem).slice(0,left))x.amount++;
          return parts.map(x=>x.amount);
        };
        const cash=distribute(Math.ceil(head/2)),carry=distribute(Math.floor(head/2));
        winners.forEach((w,j)=>{
          if(cash[j])expected.push([String(p.id),w.id,cash[j]]);
          heads.set(w.id,heads.get(w.id)+carry[j]);
          kills.push({hand:h.hand_no,victim:p.nick,winner:w.nick,cash:cash[j],carry:carry[j]});
        });
      }
    }
    assert.equal(heads.size,1);
    const [[champion,head]]=heads;
    assert.equal(JSON.parse(hands.at(-1).players).find(p=>p.id===champion).stack,CHIPS);
    expected.push(['champion',champion,head]);
    const actual=bounties.map(x=>[x.reference.split(':').at(-2),x.user_id,x.amount]);
    assert.deepEqual(actual.sort(),expected.sort());
    
    assert.ok(hands.some(h=>JSON.parse(h.actions).some(a=>a.nick===humanUser.nick && ['call','check'].includes(a.action))));
    const detail=(await srv.get('/api/tournaments/'+id,{token:human})).data;
    assert.deepEqual(detail.players.map(p=>p.rank),Array.from({length:ENTRANTS},(_,i)=>i+1));
    assert.equal(detail.players[0].id,champion);
    const paid=detail.players.map(p=>p.payout);
    assert.ok(paid[0]>0 && paid.every((v,i)=>i===0||v<=paid[i-1]),'prizes fall with the finishing place: '+paid);
    for(const p of detail.players){
      assert.equal(p.payout,prizes.filter(x=>x.user_id===p.id).reduce((n,x)=>n+x.amount,0));
      assert.equal(p.bounty,bounties.filter(x=>x.user_id===p.id).reduce((n,x)=>n+x.amount,0));
    }
    // Replay the ledger shape of a two-way deal: the deal credits precede the terminal awards.
    const runner=detail.players[1].id;
    db.prepare("UPDATE transactions SET amount=30 WHERE tournament_id=? AND kind='tourney_win' AND user_id=?").run(id,champion);
    for(const [uid,amount] of [[champion,70],[runner,50]]){
      db.prepare("INSERT INTO transactions(user_id,tournament_id,kind,currency,amount,balance_after,memo,reference) VALUES(?,?,'tourney_payout','PLAY',?,0,'Event — ICM deal',?)")
        .run(uid,id,amount,'deal:'+id+':test:'+uid);
    }
    const dealt=(await srv.get('/api/tournaments/'+id,{token:human})).data;
    assert.deepEqual(dealt.players.map(p=>[p.id,p.rank,p.payout,p.bounty]),
      detail.players.map((p,i)=>[p.id,i+1,i===0?100:i===1?p.payout+50:p.payout,p.bounty]));
    assert.deepEqual(dealt.settledAwards.map(p=>p.amount),dealt.players.map(p=>p.payout).filter(v=>v>0));
    if(process.env.PKO_AUDIT_PATH)writeFileSync(process.env.PKO_AUDIT_PATH,JSON.stringify({id,names,normalPlayer:humanUser.id,bots,kills,champion,head,tx,hands},null,2));
  } finally { db.close(); await srv.stop(); rmSync(srv.dataDir, { recursive: true, force: true }); }
});
