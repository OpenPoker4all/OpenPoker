import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PokerTable } from './table.js';

const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'dangg-native-spin-'));
process.env.GGPOKER_DATA = directory;
const { db, addTransactionEx, buyInsuredSpinSeat, refundOpenSessions } = await import('./db.js');
const { settleSpinInsurance, settleSpinPayout } = await import('./spin-ledger.js');
process.once('exit', () => { db.close(); fs.rmSync(directory, { recursive: true, force: true }); });
const balance = id => db.prepare('SELECT balance FROM users WHERE id=?').get(id).balance;
const config = (key = 'native-5000') => ({ id: key, name: key, game: 'spingold', spin_product: key,
  min_buyin: key === 'native-5000' ? 500000 : 1000000,
  max_buyin: key === 'native-5000' ? 500000 : 1000000, seats: 3, sb: 10, bb: 20 });
let sequence = 0;
function user() {
  const nick = `Native${++sequence}`;
  return Number(db.prepare('INSERT INTO users(login,nick,password,balance) VALUES(?,?,?,?)')
    .run(nick, nick, 'test', 4000000).lastInsertRowid);
}

test('5k/x2 automated players finish with saved hands and the correct wallet prize recipient', () => {
  const cfg = config();
  const ids = [user(), user(), user()];
  const initial = ids.map(balance);
  const table = new PokerTable(cfg, {
    onSpinInsurance: settleSpinInsurance, onSpinPayout: settleSpinPayout,
    onHandSave: h => db.prepare(`INSERT INTO hands(hand_id,hand_no,table_id,players,board,pot,result,meta)
      VALUES(?,?,?,?,?,?,?,?)`).run(h.handId,h.handNo,h.tableId,JSON.stringify(h.players),
      h.board.join(' '),h.pot,JSON.stringify(h.result),JSON.stringify(h.meta)),
  });
  table.spinTicket = () => 99_999_999;
  table.holdStart = true;
  for (const [i, id] of ids.entries()) {
    const sessionId = `native-paid:${id}`;
    if (i === 0) buyInsuredSpinSeat(id, 500000, sessionId, 'native', cfg);
    else addTransactionEx(id,'buyin',-500000,'native','USD', { sessionId,reference:`in:${sessionId}:1` });
    table.sit({ id,nick:`Bot-controlled ${id}`,insurance:i === 0,insurancePremium:i === 0 ? 500000 : 0 },i,1,sessionId);
  }
  table.holdStart = false;
  table.maybeStart();
  for (let turn = 0; turn < 1000 && !table.spinWinner; turn++) {
    if (table.actor != null) assert.equal(table.act(table.actor,'allin').ok,true);
    else table.tick(Math.max(Date.now(),table.nextHandAt,table.handClearAt) + 1);
  }
  assert.ok(table.spinWinner,'automated game reaches its final hand');
  const rows = db.prepare('SELECT * FROM hands WHERE table_id=? ORDER BY hand_no').all(cfg.id);
  assert.ok(rows.length > 0);
  const carry = new Map(ids.map(id => [id,300]));
  for (const row of rows) {
    const players = JSON.parse(row.players);
    for (const p of players) {
      assert.equal(p.stack + p.totalBet - p.win,carry.get(p.id),`saved hand ${row.hand_no}: ${p.id}`);
      carry.set(p.id,p.stack);
    }
    assert.equal([...carry.values()].reduce((a,b) => a+b),900);
    assert.equal(JSON.parse(row.meta).spin.entryRaw,500000);
  }
  const winners = [...carry].filter(([,stack]) => stack === 900);
  assert.equal(winners.length,1);
  const winnerId = winners[0][0];
  assert.equal(table.spinWinner.id,winnerId,'declared winner agrees with the last saved hand');
  for (const [i,id] of ids.entries()) {
    const prize = id === winnerId ? 1000000 : 0;
    assert.equal(balance(id),initial[i] - 500000 + (i === 0 ? 500000 : 0) + prize);
    const receipts = db.prepare('SELECT amount FROM transactions WHERE user_id=? AND reference=?')
      .all(id,`out:native-paid:${id}`);
    assert.deepEqual(receipts.map(r => r.amount),[prize],'exactly one place receipt to the saved-hand recipient');
  }
  assert.equal(refundOpenSessions(),0,'finished entries and the x2 refund cannot be paid again after restart');
  assert.equal(refundOpenSessions(),0);
});

test('native 5k and 10k insurance refund entry plus premium in wallet units, once', () => {
  for (const key of ['native-5000','native-10000']) {
    const cfg = config(key), id = user(), before = balance(id), sessionId = `refund-${id}`;
    const stake = cfg.min_buyin;
    assert.throws(() => buyInsuredSpinSeat(id,stake,sessionId,'native'),/stake/i,
      'large wallet stakes need their explicit product configuration');
    buyInsuredSpinSeat(id,stake,sessionId,'native',cfg);
    const table = {cfg,humans:() => [{id,sessionId,insurance:true}]};
    assert.equal(balance(id),before-2*stake);
    settleSpinInsurance(table,{multiplier:2});
    settleSpinInsurance(table,{multiplier:2});
    assert.equal(balance(id),before);
    assert.deepEqual(db.prepare("SELECT amount FROM transactions WHERE user_id=? AND kind='insurance_refund'")
      .all(id).map(r => r.amount),[2*stake]);
    assert.equal(refundOpenSessions(),0,'a crash cannot refund entry again after the full x2 insurance return');
  }
});

test('crash recovery returns a native entry and premium once without using the one-chip waiting marker', () => {
  const cfg = config(), id = user(), before = balance(id), sessionId = `crash-${id}`;
  buyInsuredSpinSeat(id,cfg.min_buyin,sessionId,'native',cfg);
  assert.equal(refundOpenSessions(),1);
  assert.equal(balance(id),before);
  assert.equal(refundOpenSessions(),0);
  assert.deepEqual(db.prepare("SELECT amount FROM transactions WHERE reference=?")
    .all(`refund:${sessionId}`).map(r => r.amount),[1000000]);
});
