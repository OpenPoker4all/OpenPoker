import test from 'node:test';
import assert from 'node:assert/strict';
import {buyinBandOf,registrationOpen,phaseOf,filterTournaments,DEFAULT_TOURNAMENT_FILTERS} from '../src/lib/tournamentFilters.ts';
import {eventClock} from '../src/lib/mobileLobby.ts';
const now=Date.parse('2026-11-30T12:15:00Z');
const flip={id:'flip',name:'Flip',status:'running',start_at:'2026-11-30T12:05:00Z',buyin:100,fee:0,late_reg:0,registration_closed_at:0,entry_closes_at:Date.parse('2026-11-30T13:00:00Z')};
const lateQuery=time=>({...DEFAULT_TOURNAMENT_FILTERS,status:'late',nowMs:time,registered:[]});
test('Late reg filter keeps the running Flip whose countdown still allows flight entry',()=>{
 assert.equal(eventClock(flip,now).value,'45:00');
 assert.equal(phaseOf(flip,now),'late');
 assert.deepEqual(filterTournaments([flip],lateQuery(now)),[flip]);
});
test('flight entry closes at the same instant in the card clock and Late reg filter',()=>{
 assert.equal(eventClock(flip,flip.entry_closes_at).tone,'run');
 assert.equal(phaseOf(flip,flip.entry_closes_at),'running');
 assert.deepEqual(filterTournaments([flip],lateQuery(flip.entry_closes_at)),[]);
});
test('ordinary registration windows and their explicit cutoff remain authoritative',()=>{
 const t={...flip,entry_closes_at:undefined,late_reg:60};
 assert.equal(phaseOf(t,now),'late');
 assert.equal(phaseOf({...t,registration_closed_at:now},now),'running');
});

test('buy-in bands use the displayed amount including fees across wallets', () => {
  for (const [buyin, fee, expected] of [[5, 0, 'micro'], [5, 1, 'low'], [25, 1, 'mid'], [100, 0, 'mid'], [1000, 80, 'high']]) {
    const event = { ...flip, buyin, fee };
    assert.equal(buyinBandOf({ ...event, play_money: 1, payout_curve: 'gg' }), expected);
    assert.equal(buyinBandOf({ ...event, ruleset: 'play_flip_go' }), expected);
    assert.equal(buyinBandOf({ ...event, chip_economy: true }), expected);
    assert.equal(buyinBandOf({ ...event, buyin: buyin * 100, fee: fee * 100 }), expected);
  }
});

test('registration respects current seats and the entry deadline, including before the scheduler runs', () => {
  const full = { ...flip, entrants: 2, max_players: 2 };
  assert.equal(registrationOpen(full, now), false);
  assert.equal(registrationOpen({ ...full, registrationFull: false }, now), true);
  assert.equal(registrationOpen({ ...full, activeEntries: 1 }, now), true);
  assert.equal(registrationOpen({ ...flip, registrationFull: true }, now), false);
  assert.equal(registrationOpen({ ...flip, status: 'registering', entry_closes_at: now }, now), false);
  assert.equal(registrationOpen({ ...flip, status: 'registering', entry_closes_at: undefined }, now), false);
  assert.equal(registrationOpen({ ...flip, status: 'registering' }, now), true);
});
