import test from 'node:test';
import assert from 'node:assert/strict';
import { PokerTable } from './table.js';
const card = s => ({ r: s[0], s: s[1], v: '23456789TJQKA'.indexOf(s[0]) + 2 });
function settle(entries, bounty = 5, configure = () => {}) {
  const table = new PokerTable({ id: 'bounty-test', name: 'Bounty', game: 'holdem', seats: entries.length, sb: 1, bb: 2,
    tournament: { mode: 'BOUNTY', legacyBounties: true, bounty, prizePool: 0, progressiveBounty: configure.progressiveBounty === true } });
  table.button = 0;
  entries.forEach(([bet, cards], index) => {
    table.seats[index].player = { id: index + 1, nick: `P${index + 1}`, seat: index, stack: 0, totalBet: bet, bet: 0,
      inHand: true, folded: false, cards: cards.map(card), winAmount: 0, allIn: true, isBot: false };
  });
  table.board = ['2s', '3d', '7h', '9c', 'Kd'].map(card);
  table.pot = entries.reduce((sum, [bet]) => sum + bet, 0);
  table.handNo = 1; table.street = 'river'; table.lastAggressor = 2;
  const awards = [], events = [];
  table.hooks = { onBounty: (_table, award) => awards.push(award) };
  table.emit = event => events.push(event);
  table.doShowdown();
  table.nextHandAt = 1;
  configure(table);
  table.tick(2);
  return { table, awards, events };
}
const shares = award => award.shares.map(s => [s.winnerId, s.amount]);
test('a losing last aggressor with an uncalled return gets no bounty', () => {
  const { awards } = settle([[100, ['Qh', 'Jd']], [120, ['Th', '8d']], [110, ['Ah', 'Ad']]]);
  assert.equal(awards.length, 1);
  assert.equal(awards[0].bustedId, 1);
  assert.deepEqual(shares(awards[0]), [[3, 5]]);
});
test('covering tied winners split once, odd chip clockwise from dealer', () => {
  const { table, awards, events } = settle([[100, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]]);
  assert.deepEqual(shares(awards[0]), [[2, 3], [1, 2]]);
  assert.equal(awards[0].amount, 5);
  assert.deepEqual(events.filter(e => e.type === 'bounty').map(e => e.amount), [3, 2]);
  table.tick(3);
  assert.equal(awards.length, 1);
});
test('only the tied winner who covers the loser receives the bounty', () => {
  const { awards } = settle([[50, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]]);
  assert.deepEqual(shares(awards[0]), [[2, 5]]);
});
test('a higher side-pot winner cannot take the short player bounty', () => {
  const { awards } = settle([[50, ['Ah', 'Ad']], [100, ['Qh', 'Qd']], [25, ['Jh', 'Td']], [100, ['Th', '8d']]]);
  assert.deepEqual(shares(awards.find(a => a.bustedId === 3)), [[1, 5]]);
  assert.deepEqual(shares(awards.find(a => a.bustedId === 4)), [[2, 5]]);
});
test('a one-chip bounty is never rounded up for every tied winner', () => {
  const { awards, events } = settle([[100, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]], 1);
  assert.deepEqual(shares(awards[0]), [[2, 1], [1, 0]]);
  assert.equal(events.filter(e => e.type === 'bounty').reduce((sum, e) => sum + e.amount, 0), 1);
});

test('a failed payout retries the same Mystery draw before ranking or clearing the busted seat', () => {
  let firstDraw;
  const { awards } = settle([[100, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]], 50, table => {
    table.mystery = true;
    const original = table.hooks.onBounty;
    table.hooks.onBounty = (_table, award) => { firstDraw = structuredClone(award); throw new Error('temporary payout failure'); };
    assert.throws(() => table.tick(2), /temporary payout failure/);
    assert.equal(table.finished.length, 0);
    assert.equal(table.seats[2].player.id, 3);
    table.hooks.onBounty = original;
  });
  assert.equal(awards.length, 1);
  assert.equal(awards[0].amount, firstDraw.amount);
  assert.deepEqual(awards[0].shares, firstDraw.shares);
});

test('Cash Chip bounty notifications preserve the whole-chip amount and unit', () => {
  const { events } = settle([[100, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]], 13,
    table => { table.cfg.chip_economy = 1; });
  const messages = events.filter(e => e.type === 'bounty');
  assert.deepEqual(messages.map(e => [e.chipEconomy, e.amount]), [[true, 7], [true, 6]]);
});

test('progressive bounty pays half and carries the other half onto the winner', () => {
  const { table, awards, events } = settle([[100, ['Ah', 'Qd']], [100, ['As', 'Qc']], [100, ['Jh', 'Td']]], 13,
    Object.assign(() => {}, { progressiveBounty: true }));
  assert.equal(awards[0].progressive, true);
  assert.equal(awards[0].amount, 13);
  assert.equal(awards[0].cashAmount, 6);
  assert.equal(awards[0].carryAmount, 7);
  assert.equal(events.filter(e => e.type === 'bounty').reduce((sum, e) => sum + e.amount, 0), 6);
  assert.equal(table.seatOf(2).player.bounty, 4);
});

test('settled Mystery Battle receipts determine emitted whole-chip bounty notices',()=>{
 const {events}=settle([[100,['Ah','Qd']],[100,['As','Qc']],[100,['Jh','Td']]],1,table=>{
  delete table.tournament.legacyBounties;
  table.tournament.mysteryBattle=true;
  table.hooks.onBounty=(_table,award)=>Object.assign(award,{amount:100,mystery:true,playChips:true,shares:award.shares.map(s=>({...s,amount:50}))});
 });
 assert.deepEqual(events.filter(e=>e.type==='bounty').map(e=>[e.amount,e.mystery,e.playChips]),[[50,true,true],[50,true,true]]);
});

test('a restored mid-hand Mystery table reads the live draw phase instead of skipping the envelope', () => {
  const phases = [];
  const { awards } = settle([[100, ['Ah', 'Ad']], [100, ['Qh', 'Qd']]], 50, table => {
    table.mystery = true;
    table.mysteryPhase = undefined; // lost across snapshot/restore
    table.tournament.mysteryPhase = () => ({ closed: true, left: 2, places: 2 });
    table.tournament.settleBounty = (_id, _winners, phase) => { phases.push(phase); return []; };
  });
  assert.equal(awards.length, 0);
  assert.deepEqual(phases, [{ closed: true, left: 2, places: 2 }]);
});

test('Mystery settles each knockout at its current finishing place after the bubble moves', () => {
  const settled = [];
  settle([[100,['Ah','Ad']], [100,['Qh','Qd']], [100,['Jh','Td']]],50,table => {
    table.mystery = true;
    table.mysteryPhase = { closed:false,left:10,places:8 };
    table.tournament.mysteryPhase = victim => ({closed:true,left:victim === 2 ? 8 : 9,places:8});
    table.tournament.settleBounty = (victim,_winners,phase) => { settled.push([victim,phase.closed,phase.left]); };
  });
  assert.deepEqual(settled,[[2,true,8],[3,true,9]]);
});

test('funded PKO knockout carries the PLAY unit to the table notification', () => {
  const {events}=settle([[100,['Ah','Ad']],[100,['Qh','Qd']]],50,table=>{
    table.cfg.ruleset='play_holdem_pko';
    table.tournament.settleBounty=()=>[{winnerId:1,amount:25}];
  });
  assert.deepEqual(events.filter(e=>e.type==='bounty').map(e=>[e.amount,e.playChips]),[[25,true]]);
});
