import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { sleep, startServer } from './test-helpers.js';
import { payoutFor, payoutTable } from './tournament.js';

// Resume a settled hand rather than hoping the test user loses a random all-in.
test('a restored bust buys a second bullet, ranks once, and takes one add-on', async () => {
  const id = 'two-bullets';
  const tableId = 'tourney-' + id;
  let srv = await startServer();
  const { dataDir } = srv;
  let sock, db;
  try {
    const admin = await srv.login('admin','admin123');
    const route = '/api/tournaments/'+id;
    const created = await srv.post('/api/admin/tournaments',{token:admin,body:{
      id,buyin:100,fee:10,start_at:new Date(Date.now()+3600000).toISOString(),starting_stack:1000,
      break_every_min:0,reentry_max:1,rebuy_until_level:1,addon_chips:600,addon_fee:50,late_reg:60,
    }});
    assert.equal(created.status,200,JSON.stringify(created.data));
    let token;
    const players = [];
    for (let i=0;i<6;i++) {
      const nick = 'bullet_'+i;
      const response = await srv.post('/api/auth/register',{body:{login:nick,nick,password:'secret12'}});
      token = response.data.token;
      assert.equal((await srv.post(route+'/register',{token})).status,200);
      players.push({id:(await srv.get('/api/me',{token})).data.user.id,nick,seat:i,stack:1000});
    }
    const balance = await srv.balance(token);
    const hero = players.pop();
    const other = players.pop();
    await srv.stop();
    db = new DatabaseSync(join(dataDir,'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    // An add-on from a previous edition, before either of this run's bullets.
    db.prepare("INSERT INTO transactions(id,user_id,tournament_id,kind,amount,balance_after) VALUES(-1,?,?,'tourney_addon',-50,0)").run(hero.id,id);
    db.prepare("UPDATE tournaments SET status='running', start_at=? WHERE id=?").run(new Date().toISOString(),id);
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id IN (?,?)').run(id,hero.id,other.id);
    const state = {version:1,level:2,levelStartedAt:Date.now(),entrants:6,
      finished:[{...hero,place:6,payout:0,tableId},{...other,place:5,payout:0,tableId}],
      flights:[{id:tableId,index:1,players}]};
    db.prepare('INSERT INTO tourney_state(tournament_id,state) VALUES(?,?)').run(id,JSON.stringify(state));
    srv = await startServer({dataDir});
    const eligibility = async () => (await srv.get(route,{token})).data.tournament.reentry;
    assert.deepEqual(await eligibility(), { entries:1, remaining:1 });
    assert.equal((await srv.get(route)).data.tournament.reentry, undefined);
    // A second bullet that cannot be saved leaves the first entry and the balance as they were.
    const spent = () => db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id,hero.id)?.entry_id;
    db.prepare("INSERT INTO tourney_regs(tournament_id,user_id,entry_id) VALUES(?,?,'spent')").run(id,hero.id);
    db.exec("CREATE TRIGGER stop_entry BEFORE INSERT ON transactions WHEN NEW.kind='tourney_buyin' BEGIN SELECT RAISE(ABORT,'stopped'); END");
    assert.equal((await srv.post(route+'/register',{token})).status,500);
    db.exec('DROP TRIGGER stop_entry');
    assert.equal(spent(),'spent');
    assert.equal(await srv.balance(token),balance);
    const again = await srv.post(route+'/register',{token});
    assert.equal(again.status,200,JSON.stringify(again.data));
    assert.equal((await srv.post(route+'/register',{token})).status,400);
    const read = async () => (await srv.get(route)).data;
    const lobby = await read();
    assert.equal(lobby.tournament.entrants,7);
    assert.equal(lobby.prizePool,770);
    const seat = lobby.players.find(p => p.id === hero.id);
    assert.deepEqual([seat.entryCount,seat.stack],[2,1000]);
    const saved = JSON.parse(db.prepare('SELECT state FROM tourney_state WHERE tournament_id=?').get(id).state);
    assert.deepEqual(saved.finished.map(p => [p.id,p.place]),[[other.id,6]]);
    for (let i=0;i<40 && !(await read()).addonBreak;i++) await sleep(100);
    assert.equal((await read()).addonBreak,true);
    sock = srv.socket(token); await sock.opened;
    sock.send({type:'join_table',tableId,rejoin:true});
    const {state:offer} = await sock.next(m=>m.type==='state' && m.state.tournament?.addonOpen);
    assert.equal(offer.tournament.reloadVia,'socket');
    assert.equal(offer.tournament.addonChips,600);
    assert.equal(offer.tournament.addonCost + offer.tournament.addonFee,50);
    assert.ok(offer.tournament.addonUntil > Date.now());
    const addon = key => sock.send({type:'addon',tableId,idempotencyKey:key});
    addon('first');
    const reply = await sock.next(m => ['error','tourney_reload'].includes(m.type));
    assert.equal(reply.applied,true,JSON.stringify(reply));
    const bought = await sock.next(m=>m.type==='state' && m.state.players.some(p=>p.isMe && p.addonTaken));
    assert.equal(bought.state.players.find(p=>p.isMe).stack,1600);
    addon('second');
    await sock.nextType('error');
    assert.equal((await read()).players.find(p => p.id === hero.id).stack,1600);
    assert.equal((await read()).prizePool,820);
    assert.equal(await srv.balance(token),balance-110-50);

    // Resume the same event after the second bullet is spent. The receipt for
    // that bullet, not the first or the add-on, must identify the final prize.
    await sock.close(); sock = null;
    await srv.stop();
    const secondEntry = db.prepare('SELECT entry_id FROM tourney_regs WHERE tournament_id=? AND user_id=?').get(id,hero.id).entry_id;
    db.prepare('DELETE FROM tourney_regs WHERE tournament_id=? AND user_id=?').run(id,hero.id);
    const replace = () => db.prepare('UPDATE tourney_state SET state=? WHERE tournament_id=?').run(JSON.stringify(state),id);
    state.entrants = 7;
    state.finished = [{...other,place:6,payout:0,tableId},{...hero,place:5,payout:0,tableId}];
    replace();
    srv = await startServer({dataDir});
    assert.deepEqual(await eligibility(), { entries:2, remaining:0 });
    assert.match((await srv.post(route+'/register',{token})).data.error,/already entered/i);
    assert.equal(await srv.balance(token),balance-160);
    await srv.stop();

    state.flights[0].players = [players[0]];
    state.finished = [other,...players.slice(1),hero].map((p,i) => ({...p,place:6-i,payout:0,tableId}));
    replace();
    srv = await startServer({dataDir});
    for (let i=0;i<60 && (await read()).tournament.status !== 'completed';i++) await sleep(100);
    assert.equal((await read()).tournament.status,'completed');
    // The hero's second bullet finishes 2nd of 7 entries (3 paid) in an 820 pool.
    const awards = db.prepare("SELECT reference,amount FROM transactions WHERE tournament_id=? AND user_id=? AND kind='tourney_payout'").all(id,hero.id);
    assert.deepEqual(awards.map(r => [r.reference,r.amount]),[['prize:'+secondEntry,payoutFor(payoutTable(7,820),2)]]);
  } finally { db?.close(); if (sock) await sock.close(); await srv.stop(); }
});
