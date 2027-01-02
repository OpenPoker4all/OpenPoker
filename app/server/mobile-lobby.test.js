// Phone lobby helpers: the game-type list counts and the tournament row clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { eventClock, gameSummaries, MOBILE_GAMES } from '../src/lib/mobileLobby.ts';

const MIN = 60_000;
const NOW = Date.parse('2026-11-13T12:00:00Z');
const at = (offsetMin) => new Date(NOW + offsetMin * MIN).toISOString();
const event = (over) => ({ id: 't', name: 'T', status: 'registering', start_at: at(30), buyin: 100, fee: 10, late_reg: 60, ...over });

test('a registering event counts down to its start in mm:ss', () => {
  assert.deepEqual(eventClock(event({ start_at: at(45.5) }), NOW), { tone: 'reg', label: 'Registering', caption: 'Starts in', value: '45:30' });
});

test('a late-reg event counts down to the close of late registration', () => {
  const clock = eventClock(event({ status: 'running', start_at: at(-10), late_reg: 60 }), NOW);
  assert.deepEqual(clock, { tone: 'late', label: 'Late reg', caption: 'Ends in', value: '50:00' });
});

test('long waits fit the phone clock without asking players to convert minutes', () => {
  assert.equal(eventClock(event({ start_at: at(1796) }), NOW).value, '29h 56m');
  assert.equal(eventClock(event({ start_at: at(100) }), NOW).value, '1h 40m');
  assert.equal(eventClock(event({ start_at: at(99.5) }), NOW).value, '99:30');
  assert.equal(eventClock(event({ status: 'running', start_at: at(-5), late_reg: 150 }), NOW).value, '2h 25m');
});

test('a running event past late registration shows no countdown', () => {
  assert.deepEqual(eventClock(event({ status: 'running', start_at: at(-90), late_reg: 60 }), NOW), { tone: 'run', label: 'Running', caption: '', value: '' });
});

test('a finished event says so', () => {
  assert.equal(eventClock(event({ status: 'completed' }), NOW).label, 'Finished');
});

test('cancelled, paused and delayed events retain their own labels without a countdown', () => {
  assert.equal(eventClock(event({ status: 'cancelled' }), NOW).label, 'Cancelled');
  assert.equal(eventClock(event({ status: 'paused' }), NOW).label, 'Paused');
  assert.deepEqual(eventClock(event({ start_at: at(-1) }), NOW), {
    tone: 'reg', label: 'Starting', caption: '', value: '',
  });
});

test('game summaries total seated players per game type (capture-gated formats have no row)', () => {
  const tables = [
    { id: 'a', game: 'holdem', players: 4 }, { id: 'b', game: 'holdem', players: 2 },
    { id: 'c', game: 'omaha5', players: 3 }, { id: 'd', game: 'rushplo', players: 5 },
    { id: 'e', game: 'battleroyale', players: 9 },
  ];
  const byKey = Object.fromEntries(gameSummaries(tables).map((g) => [g.key, g.players]));
  assert.equal(byKey.holdem, 6);
  assert.equal(byKey.plo, 3);
  assert.equal(byKey.rush, 5);
  assert.equal(byKey.aof, 0);
  assert.equal(byKey.battle, undefined);
});

test('every phone game row opens a real lobby tab', () => {
  assert.ok(MOBILE_GAMES.length >= 5);
  for (const g of MOBILE_GAMES) assert.match(g.key, /^(aof|holdem|plo|short|rush|spin)$/);
});

import { casinoTabFromRoute, CASINO_GAMES } from '../src/components/mobile/casinoGames.ts';

test('a casino deep link opens that game and anything else opens the hub', () => {
  assert.equal(casinoTabFromRoute('/casino?game=roulette'), 'roulette');
  assert.equal(casinoTabFromRoute('/casino?game=nope'), 'lobby');
  assert.equal(casinoTabFromRoute('/casino'), 'lobby');
  assert.equal(casinoTabFromRoute('/casino?game=slots'), 'lobby');
  assert.ok(CASINO_GAMES.every((g) => g.route === '/slots' || g.route === `/casino?game=${g.key}`));
});

test('the prize box shows the guarantee, the collected pool, a satellite ticket or a dash', async () => {
  const { prizeShown } = await import('../src/lib/mobileLobby.ts');
  assert.deepEqual(prizeShown({ gtd: 2_000_000, entrants: 10, buyin: 100, fee: 10 }), { kind: 'money', amount: 2_000_000 });
  assert.deepEqual(prizeShown({ gtd: 0, entrants: 10, buyin: 100, fee: 10 }), { kind: 'money', amount: 1100 });
  assert.deepEqual(prizeShown({ payout_curve: 'gg', entrants: 2, buyin: 1000, fee: 100 }), { kind: 'money', amount: 2000 });
  assert.deepEqual(prizeShown({ payout_curve: 'gg', mode: 'BOUNTY', bounty: 500, entrants: 2, buyin: 1000, fee: 100 }), { kind: 'money', amount: 1000 });
  assert.deepEqual(prizeShown({ mode: 'SATELLITE', gtd: 0, entrants: 120, buyin: 1000 }), { kind: 'ticket' });
  assert.deepEqual(prizeShown({ gtd: 0, entrants: 12, buyin: 0, fee: 0 }), { kind: 'none' }, 'a demo freeroll claims no ticket');
  assert.deepEqual(prizeShown({ chip_economy: 1, prizePool: 500, entrants: 5, buyin: 100 }), { kind: 'chips', amount: 500 });
  assert.deepEqual(prizeShown({ chip_economy: 1, prizePool: 0, entrants: 5, buyin: 0, fee: 0 }), { kind: 'none' }, 'a free club event has no prize to show');
  assert.deepEqual(prizeShown({ chip_economy: 1, prizePool: 0, entrants: 0, buyin: 100, fee: 0 }), { kind: 'chips', amount: 0 });
});

test('phone prize boxes use the authoritative whole-chip pool for multi-stack Flip',async()=>{
 const {prizeShown}=await import('../src/lib/mobileLobby.ts');
 assert.deepEqual(prizeShown({ruleset:'play_flip_go',prizePool:4500,entrants:16,buyin:100,fee:10}),{kind:'money',amount:4500});
});

 test('an explicit registration cutoff overrides the ordinary window', () => {
  const t=event({status:'running',start_at:at(-10),late_reg:60,registration_closed_at:NOW+30000});
  assert.equal(eventClock(t,NOW).value,'00:30');
  assert.equal(eventClock(t,NOW+30000).tone,'run');
});
test('Flip flight entries use the server cutoff even without ordinary late registration', () => {
  assert.equal(eventClock(event({status:'running',late_reg:0,entry_closes_at:NOW+45000}),NOW).value,'00:45');
});

test('the database zero cutoff means the configured late window remains in force',()=>{
  assert.equal(eventClock(event({status:'running',start_at:at(-10),registration_closed_at:0}),NOW).value,'50:00');
});
