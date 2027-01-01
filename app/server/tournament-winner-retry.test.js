import test from 'node:test';
import assert from 'node:assert/strict';
import { startServer, openFixtureDb, sleep } from './test-helpers.js';

test('a blocked prize cannot announce a winner or increase the stack on retries', async () => {
  let srv = await startServer();
  const { dataDir } = srv;
  const db = openFixtureDb(dataDir);
  let socket;
  try {
    const admin = await srv.login('admin','admin123');
    const ids = ['audit-east','audit-west'];
    for (const id of ids) {
      const made = await srv.post('/api/admin/tournaments', { token:admin, body:{
        name:id, id, buyin:100, fee:10, start_at:new Date(Date.now()+3600000).toISOString(),
        starting_stack:1000, break_every_min:0, late_reg:0,
      }});
      assert.equal(made.status,200);
    }
    const players = [];
    const tokens = new Map();
    let token;
    for (let seat=0; seat<4; seat++) {
      const nick = 'Shared'+seat;
      const user = (await srv.post('/api/auth/register',{body:{login:nick,nick,password:'fixture-only-123'}})).data;
      token ??= user.token;
      tokens.set(user.user.id, user.token);
      for (const id of ids) assert.equal((await srv.post('/api/tournaments/'+id+'/register',{token:user.token})).status,200);
      players.push({id:user.user.id, seat, stack:seat===0 ? 1000 : 0, nick});
    }
    const before = await srv.balance(token);
    await srv.stop();
    for (const id of ids) {
      db.prepare("UPDATE tournaments SET status='running',start_at=datetime('now','-1 minute') WHERE id=?").run(id);
      const state = {version:1,level:2,levelStartedAt:Date.now(),entrants:4,finished:[],
        flights:[{id:'tourney-'+id,index:1,players}]};
      db.prepare('INSERT INTO tourney_state(tournament_id,state) VALUES(?,?)').run(id,JSON.stringify(state));
    }
    db.exec(`CREATE TRIGGER pause BEFORE INSERT ON transactions
      WHEN NEW.tournament_id='audit-east' AND NEW.kind='tourney_win'
      BEGIN SELECT RAISE(ABORT,'audit before credit'); END`);
    srv = await startServer({dataDir});
    const wins = () => db.prepare("SELECT tournament_id FROM transactions WHERE kind='tourney_win' AND user_id=?").all(players[0].id).map(r=>r.tournament_id);
    for (let i=0; i<100 && !wins().length; i++) await sleep(100);
    assert.deepEqual(wins(), ['audit-west']);
    socket = srv.socket(token);
    await socket.opened;
    const notices = [];
    socket.ws.on('message', raw => {
      const msg = JSON.parse(String(raw));
      if (msg.event?.type==='tourney_win') notices.push(msg.event.prize);
    });
    socket.send({type:'join_table',tableId:'tourney-audit-east',rejoin:true});
    const {state} = await socket.nextType('state');
    assert.equal(state.players.find(p=>p.isMe).stack,1000);
    assert.ok(!state.tournament.winner);
    db.exec('DROP TRIGGER pause');
    await socket.next(m=>m.event?.type==='tourney_win',10000);
    assert.deepEqual(notices,[294]);
    assert.deepEqual(wins().sort(),ids);
    assert.equal(await srv.balance(token),before+588);
    await socket.close();
    socket = srv.socket(token);
    await socket.opened;
    socket.send({type:'join_table',tableId:'tourney-audit-east',rejoin:true});
    const returned = await socket.nextType('state');
    assert.equal(returned.state.tournament.winner.id, players[0].id);
    assert.equal(returned.state.tournament.winner.prize, 294);
    assert.equal(await srv.balance(token),before+588);
    // A rejoining finalist sees only their own result, even if the table has ended.
    const finishes = db.prepare("SELECT user_id, amount FROM transactions WHERE tournament_id='audit-east' AND kind='tourney_payout' ORDER BY amount DESC").all();
    assert.equal(finishes.length, 3);
    for (const { user_id, amount } of finishes) {
      await socket.close();
      socket = srv.socket(tokens.get(user_id));
      await socket.opened;
      socket.send({type:'join_table',tableId:'tourney-audit-east',rejoin:true});
      const result = await socket.next(m => m.type === 'tournament_finish', 2000);
      assert.equal(result.finish.id, user_id);
      assert.equal(result.finish.payout, amount);
      assert.ok(amount ? result.finish.place === 2 : result.finish.place > 2);
    }
  } finally { await socket?.close(); db.close(); await srv.stop(); }
});
