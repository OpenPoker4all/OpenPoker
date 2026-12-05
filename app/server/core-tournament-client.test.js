// The organizer builder's client logic: the type list matches the server, each type sends only its
// own fields, and the satellite picker lists only events the server would accept as targets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE_TYPES, CORE_GAMES, defaultCoreForm, corePayload, satelliteTargets, withSpeed, withOption, optionsOf, bountySplit, withBuyin, satelliteMinimumEntries, satelliteFundingProblem, reentryProblem } from '../src/lib/coreTournament.ts';
import { ORGANIZER_TOURNAMENT_TYPES } from './organizer-tournament-types.js';

const start = '2026-12-10T12:00:00.000Z';
const form = (type, extra = {}) => ({ ...defaultCoreForm('2026-12-10T12:00'), type, ...extra });

test('the builder lists the same six types as the server, in order', () => {
  assert.deepEqual(CORE_TYPES.map((t) => t.key), Object.keys(ORGANIZER_TOURNAMENT_TYPES));
  assert.ok(CORE_TYPES.every((t) => t.label && t.blurb));
});

test('each type sends only its own fields', () => {
  const free = corePayload(form('freezeout', { bounty: 300, rebuy_max: 2 }), start);
  assert.equal(free.type, 'freezeout');
  assert.equal(free.start_at, start);
  assert.equal(free.economy, 'play_money');
  for (const key of ['bounty', 'rebuy_max', 'reentry_max', 'target_tournament_id', 'addon_chips']) assert.equal(key in free, false, key);

  assert.equal(corePayload(form('reentry', { reentry_max: 'unlimited' }), start).reentry_max, 'unlimited');
  const rebuy = corePayload(form('rebuy_addon', { rebuy_max: 3, rebuy_until_level: 6, addon_chips: 0 }), start);
  assert.deepEqual([rebuy.rebuy_max, rebuy.rebuy_until_level, 'addon_cost' in rebuy], [3, 6, false], 'no add-on fields without add-on chips');
  const withAddon = corePayload(form('rebuy_addon', { rebuy_max: 3, rebuy_until_level: 6, addon_chips: 15000, addon_cost: 1000 }), start);
  assert.deepEqual([withAddon.addon_chips, withAddon.addon_cost], [15000, 1000]);

  const pko = corePayload(form('pko', { bounty: 400, reentry_max: 0 }), start);
  assert.equal(pko.bounty, 400);
  assert.equal('reentry_max' in pko, false, 'a freezeout bounty sends no re-entry');
  assert.equal(corePayload(form('mystery', { bounty: 500, reentry_max: 2 }), start).reentry_max, 2);
  assert.equal(corePayload(form('satellite', { target_tournament_id: 'home-t-1' }), start).target_tournament_id, 'home-t-1');
});

test('changing speed resets the level length to that structure', () => {
  assert.equal(withSpeed(form('freezeout'), 'turbo').blind_speed, 5);
  assert.equal(withSpeed(form('freezeout'), 'hyper').blind_speed, 3);
  assert.equal(corePayload(withSpeed(form('freezeout'), 'slow'), start).blind_speed, 12);
});

test('the satellite picker lists only open, later, non-satellite Play Money events', () => {
  const ok = { id: 'a', name: 'Main', buyin: 100, fee: 0, mode: 'STANDARD', status: 'registering', play_money: 1, start_at: '2026-12-10T14:00:00.000Z' };
  const events = [
    { ...ok, id: 'later', start_at: '2026-12-10T18:00:00.000Z' },
    ok,
    { ...ok, id: 'earlier', start_at: '2026-12-10T11:00:00.000Z' },
    { ...ok, id: 'sat', mode: 'SATELLITE' },
    { ...ok, id: 'running', status: 'running' },
    { ...ok, id: 'chips', play_money: 0 },
    { ...ok, id: 'free', buyin: 0, fee: 0 },
    { ...ok, id: 'fee-only', buyin: 0, fee: 10 },
    { ...ok, id: 'short-deck', ruleset: 'play_short_deck_pko' },
  ];
  assert.deepEqual(satelliteTargets(events, Date.parse(start)).map((e) => e.id), ['a', 'fee-only', 'later']);
});

test('the toggles map onto the six types the way the builder shows them', () => {
  const base = form('freezeout');
  assert.equal(withOption(base, 'mode', 'satellite').type, 'satellite');
  assert.equal(withOption(form('satellite'), 'mode', 'regular').type, 'freezeout');

  const reentry = withOption(base, 'reentry', true);
  assert.equal(reentry.type, 'reentry');
  assert.equal(withOption(reentry, 'reentry', false).type, 'freezeout');

  const rebuy = withOption(reentry, 'rebuy', true);
  assert.equal(rebuy.type, 'rebuy_addon', 'rebuys replace re-entry');
  assert.equal(withOption(rebuy, 'rebuy', false).type, 'freezeout');

  const pko = withOption(reentry, 'bounty', true);
  assert.equal(pko.type, 'pko');
  assert.notEqual(pko.reentry_max, 0, 're-entry stays on under a bounty');
  assert.equal(withOption(pko, 'bounty', false).type, 'reentry', 'dropping the bounty keeps re-entry');
  assert.equal(withOption(withOption(base, 'bounty', true), 'bounty', false).type, 'freezeout');
  assert.equal(withOption(pko, 'reentry', false).reentry_max, 0);
  assert.equal(withOption(pko, 'bountyKind', 'mystery').type, 'mystery');
  assert.equal(withOption(withOption(rebuy, 'bounty', true), 'rebuy', false).type, 'pko');

  assert.deepEqual(optionsOf(pko), { mode: 'regular', reentry: true, rebuy: false, bounty: true, bountyKind: 'pko', nstack: false });
  assert.deepEqual(optionsOf(rebuy), { mode: 'regular', reentry: false, rebuy: true, bounty: false, bountyKind: 'pko', nstack: false });
});

test('a bounty event splits the buy-in into prize pool and bounty, as GG lists it', () => {
  const pko = { ...defaultCoreForm('2026-12-05T20:00'), type: 'pko', buyin: 1000, fee: 100, bounty: 500 };
  assert.deepEqual(bountySplit(pko), { prize: 500, bounty: 500, fee: 100, problem: undefined });
  assert.deepEqual(bountySplit({ ...pko, type: 'mystery', bounty: 400 }), { prize: 600, bounty: 400, fee: 100, problem: undefined });
  assert.equal(bountySplit({ ...pko, type: 'freezeout' }), null);
  assert.equal(bountySplit(pko).problem, undefined);
  assert.equal(bountySplit({ ...pko, bounty: 1000 }).problem, 'The bounty must be less than the prize.');
});

test('changing the buy-in keeps the bounty valid, and a half-and-half split stays half', () => {
  const pko = { ...defaultCoreForm('2026-12-05T20:00'), type: 'pko', buyin: 1000, bounty: 500 };
  assert.equal(withBuyin(pko, 2000).bounty, 1000);
  assert.equal(withBuyin({ ...pko, bounty: 300 }, 2000).bounty, 300);
  assert.equal(withBuyin(pko, 2000).buyin, 2000);
  // Typed digit by digit (2, 20, 200, 2000), a half split stays half and any other bounty survives.
  const typed = (form, digits) => digits.reduce((f, v) => withBuyin(f, v), form);
  assert.equal(typed(pko, [3, 35, 350, 3500]).bounty, 1750);
  assert.equal(typed({ ...pko, bounty: 300 }, [2, 20, 200, 2000]).bounty, 300);
  assert.equal(withBuyin({ ...pko, type: 'freezeout', bounty: 500 }, 200).bounty, 500);
});

test('switching the bounty on below the default bounty starts at half the buy-in', () => {
  const small = { ...defaultCoreForm('2026-12-05T20:00'), buyin: 400 };
  const on = withOption(small, 'bounty', true);
  assert.equal(on.type, 'pko');
  assert.equal(on.bounty, 200);
  assert.equal(withOption(defaultCoreForm('2026-12-05T20:00'), 'bounty', true).bounty, 500);
});

test('a satellite starts only with enough entries to fund one seat, as the server requires', () => {
  const form = { ...defaultCoreForm('2026-12-05T20:00'), type: 'satellite', buyin: 100 };
  assert.equal(satelliteMinimumEntries(form, { buyin: 1000, fee: 100 }), 11);
  assert.equal(satelliteMinimumEntries({ ...form, buyin: 1100 }, { buyin: 1000, fee: 100 }), 2);
  assert.equal(satelliteMinimumEntries(form, undefined), 2);
});

test('the builder flags a satellite its buy-ins cannot fund, as the server refuses it', () => {
  const sat = { ...defaultCoreForm(), type: 'satellite', buyin: 100, fee: 10, max_players: 1000 };
  const target = { buyin: 2000, fee: 200 };
  assert.equal(satelliteFundingProblem(sat, target), undefined);
  assert.match(satelliteFundingProblem({ ...sat, max_players: 20 }, target), /22 entries/);
  assert.match(satelliteFundingProblem({ ...sat, buyin: 0 }, target), /buy-in above 0/);
  assert.equal(satelliteFundingProblem(sat, undefined), undefined);
});

test('the builder flags re-entry with no late registration, as the server refuses it', () => {
  const form = defaultCoreForm();
  assert.match(reentryProblem({ ...form, type: 'reentry', reentry_max: 2, late_reg: 0 }), /late registration/);
  assert.equal(reentryProblem({ ...form, type: 'reentry', reentry_max: 2, late_reg: 30 }), undefined);
  assert.equal(reentryProblem({ ...form, type: 'freezeout', reentry_max: 2, late_reg: 0 }), undefined);
  assert.equal(reentryProblem({ ...form, type: 'pko', reentry_max: 0, late_reg: 0 }), undefined);
});

test('N-Stack is offered after the six core types and sends only its stack count', () => {
  assert.deepEqual(CORE_TYPES.map((t) => t.key).slice(-3), ['nstack', 'shootout', 'aof']);
  const body = corePayload(form('nstack', { n_stacks: 4, reentry_max: 2, bounty: 300 }), '2026-12-10T12:00:00.000Z');
  assert.equal(body.type, 'nstack');
  assert.equal(body.n_stacks, 4);
  assert.equal('reentry_max' in body, false);
  assert.equal('bounty' in body, false);
  assert.equal(defaultCoreForm('2026-12-10T12:00').n_stacks, 3);
});

test('the N-Stack switch turns a freezeout into N-Stack and back', () => {
  const on = withOption(form('freezeout'), 'nstack', true);
  assert.equal(on.type, 'nstack');
  assert.equal(optionsOf(on).nstack, true);
  assert.equal(optionsOf(on).reentry, false);
  assert.equal(withOption(on, 'nstack', false).type, 'freezeout');
  assert.equal(withOption(form('pko'), 'nstack', false).type, 'pko', 'switching it off elsewhere changes nothing');
});

test('Shootout is a game mode with no late registration and no extra options', () => {
  const shootout = withOption(form('pko', { late_reg: 90, bounty: 300 }), 'mode', 'shootout');
  assert.equal(shootout.type, 'shootout');
  assert.equal(optionsOf(shootout).mode, 'shootout');
  const body = corePayload(shootout, '2026-12-10T12:00:00.000Z');
  assert.equal(body.type, 'shootout');
  assert.equal(body.late_reg, 0, 'registration closes at the start');
  assert.equal('bounty' in body, false);
  assert.equal(withOption(shootout, 'mode', 'regular').type, 'freezeout');
  const fromMultiDay = withOption(form('freezeout', { multi_day: true }), 'mode', 'shootout');
  assert.equal(fromMultiDay.multi_day, false, 'a Shootout plays in one day');
  assert.equal('multi_day' in corePayload({ ...fromMultiDay, multi_day: true }, start), false, 'the server never gets a multi-day Shootout');
});

test('All-in or Fold is a game mode with a fixed stack and no late registration', () => {
  const aof = withOption(form('reentry', { late_reg: 90, reentry_max: 2 }), 'mode', 'aof');
  assert.equal(aof.type, 'aof');
  assert.equal(optionsOf(aof).mode, 'aof');
  const body = corePayload(aof, '2026-12-10T12:00:00.000Z');
  assert.equal(body.type, 'aof');
  assert.equal(body.late_reg, 0);
  assert.equal('reentry_max' in body, false);
  assert.equal(withOption(aof, 'mode', 'regular').type, 'freezeout');
});

test("Game: Hold'em by default, Pot-Limit Omaha on request, and All-in or Fold always Hold'em", () => {
  assert.deepEqual(CORE_GAMES.map((g) => g.key), ['NLH', 'PLO', 'PLO-5', 'Short Deck']);
  assert.equal(corePayload(form('freezeout', { game: 'Short Deck' }), start).format, 'Short Deck');
  assert.equal(corePayload(form('freezeout'), start).format, 'NLH');
  assert.equal(corePayload(form('pko', { game: 'PLO', bounty: 300 }), start).format, 'PLO');
  assert.equal(corePayload(form('aof', { game: 'PLO' }), start).format, 'NLH', "the server refuses an Omaha All-in or Fold");
});
