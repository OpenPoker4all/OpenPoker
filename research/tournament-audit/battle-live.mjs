import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { startServer, sleep } from '../../app/server/test-helpers.js';

const timeoutPath = process.argv.includes('--timeout');
const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
const db = new DatabaseSync(`${srv.dataDir}/ggpoker.db`);
db.exec('PRAGMA busy_timeout = 5000');
const event = `play_mystery_battle-${timeoutPath ? 'timeout' : 'natural'}-${Date.now()}`;
const api = `/api/tournaments/${event}`;
const sockets = [];
const accounts = [];
const stages = new Set();
try {
  db.prepare(`INSERT INTO tournaments
    (id,name,game,format,mode,ruleset,buyin,fee,gtd,start_at,status,max_players,entrants,starting_stack,blind_speed,late_reg,play_money,enabled)
    VALUES (?,?,?,?,?,?,92,8,0,?,'registering',18,0,1000,1,0,1,1)`).run(
      event, 'Play Mystery Battle live audit', 'rush', 'NLH', 'MYSTERY', 'play_mystery_battle',
      new Date(Date.now() + 3600000).toISOString());
  for (let i = 0; i < 18; i++) {
    const r = await srv.post('/api/auth/register', { body: { login: `mbrlive${i}`, nick: `MBR Live ${i}`, password: 'mbr-live-password' } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    db.prepare('UPDATE users SET balance=1000*100 WHERE id=?').run(r.data.user.id);
    const reg = await srv.post(`${api}/register`, { token: r.data.token });
    assert.equal(reg.status, 200, JSON.stringify(reg.data));
    accounts.push({ ...r.data, id: r.data.user.id });
  }
  db.prepare("UPDATE tournaments SET start_at=?, late_reg=0 WHERE id=?").run(new Date(Date.now() - (timeoutPath?601000:1000)).toISOString(), event);
  for (let i = 0; i < 100; i++) {
    if (db.prepare('SELECT status FROM tournaments WHERE id=?').get(event)?.status === 'running') break;
    await sleep(50);
  }
  for (const account of accounts) {
    const ws = srv.socket(account.token); sockets.push(ws); await ws.opened;
    const acted = new Set();
    ws.ws.on('message', raw => {
      const msg = JSON.parse(raw);
      if (msg.type === 'table_move') { ws.send({ type: 'join_table', tableId: msg.tableId }); return; }
      const state = msg.state;
      if (msg.type !== 'state' || !state?.tournament) return;
      if (state.tournament.mysteryBattleStage) stages.add(state.tournament.mysteryBattleStage);
      const key = `${state.id}:${state.handNo}:${state.turnNo}`;
      if (state.actor === account.id && !acted.has(key)) {
        acted.add(key); ws.send({ type: 'action', action: 'allin', tableId: state.id, handNo: state.handNo, turnNo: state.turnNo });
      }
    });
    const play = await srv.post(`${api}/play`, { token: account.token });
    assert.equal(play.status, 200, JSON.stringify(play.data));
    ws.send({ type: 'join_table', tableId: play.data.tableId });
  }
  for (let i = 0; i < 1200; i++) {
    await sleep(100);
    if (db.prepare('SELECT status FROM tournaments WHERE id=?').get(event)?.status === 'completed') break;
  }
  const tx = db.prepare('SELECT user_id,kind,amount,currency,reference FROM transactions WHERE tournament_id=? ORDER BY id').all(event);
  assert.equal(tx.filter(x => x.kind === 'tourney_buyin').length, 18, 'exactly 18 entry debits');
  assert.equal(tx.filter(x => x.kind === 'tourney_buyin').reduce((s, x) => s + x.amount, 0), -1800, '18 entries plus 144 fees');
  const bounties = tx.filter(x => x.kind === 'mystery_bounty');
  const envelopes=db.prepare('SELECT busted,hand,draw,amount FROM battle_envelopes WHERE event=? ORDER BY rowid').all(event);
  assert.equal(envelopes.length,8,'eight distinct final knockouts');
  assert.equal(bounties.reduce((s, x) => s + x.amount, 0), 756);
  const placements = tx.filter(r=>r.amount>0).filter(x => ['tourney_payout', 'tourney_win'].includes(x.kind)).map(x => x.amount).sort((a, b) => b - a);
  assert.deepEqual(placements, [400, 300, 200]);
  const hands = db.prepare('SELECT meta FROM hands WHERE tournament_id=?').all(event).map(x => JSON.parse(x.meta || '{}'));
  assert.ok(hands.length > 0, 'saved live hands');
  assert.ok(hands.every(h => h.mysteryBattle?.tournamentId === event), 'every hand event-tagged');
  assert.ok(hands.some(h => h.mysteryBattle?.stage === 'final'), 'final hands saved');
  if (timeoutPath) assert.ok(hands.some(h => h.mysteryBattle?.stage === 'shootout'), 'timeout shootout hands saved');
  const handRows=db.prepare('SELECT hand_id,hand_no,table_id,board,pot,actions,result,meta FROM hands WHERE tournament_id=? ORDER BY id').all(event);
  for(const e of envelopes)assert.ok(handRows.some(h=>h.hand_id===e.hand&&JSON.parse(h.meta).mysteryBattle.stage==='final'));
  for(const p of accounts)assert.equal(db.prepare('SELECT balance / 100 AS play_chips FROM users WHERE id=?').get(p.id).play_chips,1000+tx.filter(r=>r.user_id===p.id).reduce((s,r)=>s+r.amount,0));
  assert.equal(tx.reduce((s,r)=>s+r.amount,0),-144);
  assert.ok(tx.every(r=>r.currency==='PLAY'));
  const result={event,timeoutPath,entries:18,bounties:bounties.reduce((s,r)=>s+r.amount,0),placements,hands:hands.length,envelopes:envelopes.length};
  const out=process.env.REPLAY_PATH;if(out)fs.writeFileSync(out,JSON.stringify({...result,handRows,ledger:tx,draws:envelopes},null,2));
  console.log(JSON.stringify(result));
} finally {
  await Promise.all(sockets.map(s => s.close())); db.close(); await srv.stop();
}
