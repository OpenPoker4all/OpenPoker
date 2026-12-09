// Two real qualifier flights feed one real PokerTable Go final. Writes a replay trace.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.GGPOKER_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'flip-bots-'));
const { db, addTransactionEx } = await import('../../app/server/db.js');
const { PokerTable } = await import('../../app/server/table.js');
const { runFlipFlight, combineGoStacks } = await import('../../app/server/flip.js');
const trace = { event: 'flip-go-bots', flights: [], go: null, wallet: [] };
try {
  const players = [];
  for (let i = 0; i < 12; i++) {
    const id = Number(db.prepare('INSERT INTO users(login,nick,password,balance,play_chips) VALUES(?,?,?,100000,0)').run(`flipbot${i}`, `Flip Bot ${i}`, 'fixture').lastInsertRowid);
    players.push({ id, stack: 1000 });
  }
  for (const p of players) addTransactionEx(p.id, 'tourney_buyin', -1000, 'Flip & Go entry', 'PLAY', { tournamentId: 'flip-go-final', reference: `flip-entry:${p.id}`, onDuplicate: 'skip' });
  const qualifiers = [];
  for (let flight = 0; flight < 2; flight++) {
    let contenders = players.slice(flight * 6, flight * 6 + 6); let rounds = 0; const records = [];
    while (contenders.length > 1) {
      assert.ok(++rounds<250);
      const result=runFlipFlight(contenders);
      assert.equal(result.boards.length,result.seats.length>2?2:1);
      assert.equal(result.pot,result.winners.reduce((n,p)=>n+p.stack,0));
      records.push(result);
      contenders = result.winners;
    }
    qualifiers.push(contenders[0]);
    trace.flights.push({ flight: flight + 1, rounds: records.length, records, qualifier: contenders[0] });
  }
  const field = combineGoStacks(qualifiers);
  assert.ok(field.length >= 2, 'two flights must produce a Go field');
  let saved;
  const table = new PokerTable({ id: 'flip-go-final', name: 'Flip Go Final', game: 'holdem', sb: 50, bb: 100, seats: field.length, min_buyin: 100, max_buyin: 10000, tournament: { mode: 'STANDARD', prizePool: field.reduce((n, p) => n + p.stack, 0), managed: true } }, { onHandSave: (h) => { saved = h; } });
  table.holdStart=true;
  field.forEach((p, i) => table.sit({ id: p.id, nick: `Flip Bot ${p.id}`, isBot: true }, i, p.stack));
  table.holdStart = false; table.maybeStart();
  const goHands = [];
  for(let turns=0;turns<1000;turns++){
    if(table.actor!=null){assert.ok(table.act(table.actor,'allin').ok)}else table.tick(Date.now()+100000);
    if(!saved)continue;
    goHands.push(saved);
    assert.equal(saved.players.reduce((n,p)=>n+p.stack,0),12000);
    if(saved.players.some(p=>p.stack===12000))break;
    saved=null;table.nextHandAt=0;table.startHand();
  }
  const goWinner=goHands.at(-1).players.find(p=>p.stack===12000)?.id;
  assert.ok(goWinner,'no final winner');
  const order=[goWinner,field.find(p=>p.id!==goWinner).id];
  const payouts = [7200, 4800];
  order.forEach((id, i) => addTransactionEx(id, 'flip_go_payout', payouts[i], `Flip & Go Go Stage place ${i + 1}`, 'PLAY', { tournamentId: 'flip-go-final', reference: `flip-go:flip-go-final:place:${i + 1}`, onDuplicate: 'skip' }));
  const wallet = db.prepare("SELECT user_id,kind,currency,amount,tournament_id,reference FROM transactions WHERE tournament_id='flip-go-final'").all();
  assert.equal(wallet.filter((r) => r.kind === 'flip_go_payout').reduce((n, r) => n + r.amount, 0), 12000);
  assert.equal(wallet.filter((r) => r.kind === 'tourney_buyin').reduce((n, r) => n + r.amount, 0), -12000);
  const balances = db.prepare('SELECT id,balance / 100 AS play_chips FROM users WHERE id IN ('+players.map(()=>'?').join(',')+') ORDER BY id').all(...players.map((p) => p.id));
  assert.equal(balances.reduce((n, r) => n + r.play_chips, 0), 12000);
  trace.go = { hands: goHands.map((h) => ({ handId: h.handId, board: h.board, pot: h.pot, winners: h.result.winners, actions: h.actions })), finishOrder: order, payouts };
  trace.wallet = wallet;
  const out = process.argv[2] || 'flip-go-run.json';
  fs.writeFileSync(out, JSON.stringify(trace, null, 2));
  console.log(JSON.stringify({ flights: trace.flights.length, qualifierRounds: trace.flights.map((f) => f.rounds), goHands: goHands.length, walletEntries: wallet.length, finishOrder: order, awarded: 12000, output: out }));
} finally { db.close(); fs.rmSync(process.env.GGPOKER_DATA, { recursive: true, force: true }); }
