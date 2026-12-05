// The organizer builder's client logic: the type list matches the server, each type sends only its
// own fields, and the satellite picker lists only events the server would accept as targets.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CORE_TYPES, CORE_GAMES, withGame, tableSizesFor, defaultCoreForm, corePayload, satelliteTargets, withSpeed, withOption, optionsOf, bountySplit, withBuyin, satelliteMinimumEntries, satelliteFundingProblem, reentryProblem, withTimeLimit, timeLimitProblem, timeLimitAllowed, withEarlyBird, earlyBirdOn, earlyBirdStack, withFeaturedFinalTable, fftOn } from '../src/lib/coreTournament.ts';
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
  assert.deepEqual(CORE_TYPES.map((t) => t.key).slice(-4), ['nstack', 'shootout', 'aof', 'flipout']);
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

test('Flipout is a game mode: Hold\'em, no late registration, one day', () => {
  const flipout = withOption(form('reentry', { late_reg: 90, reentry_max: 2, game: 'PLO', multi_day: true }), 'mode', 'flipout');
  assert.equal(flipout.type, 'flipout');
  assert.equal(optionsOf(flipout).mode, 'flipout');
  assert.equal(flipout.multi_day, false);
  const body = corePayload({ ...flipout, multi_day: true }, start);
  assert.equal(body.type, 'flipout');
  assert.equal(body.format, 'NLH', 'the server refuses an Omaha Flipout');
  assert.equal(body.late_reg, 0);
  assert.equal('reentry_max' in body, false);
  assert.equal('multi_day' in body, false);
  assert.equal(withOption(flipout, 'mode', 'regular').type, 'freezeout');
});

test("Game: Hold'em by default, Pot-Limit Omaha on request, and All-in or Fold always Hold'em", () => {
  assert.deepEqual(CORE_GAMES.map((g) => g.key), ['NLH', 'PLO', 'PLO-5', 'PLO-6', 'Short Deck']);
  const sixCard = withGame(form('freezeout', { table_size: 9 }), 'PLO-6');
  assert.deepEqual([sixCard.game, sixCard.table_size], ['PLO-6', 6], 'PLO-6 switches the table to 6-max');
  assert.deepEqual(tableSizesFor(sixCard), [6]);
  assert.deepEqual(tableSizesFor(withGame(sixCard, 'PLO')), [6, 8, 9]);
  assert.equal(corePayload(form('freezeout', { game: 'Short Deck' }), start).format, 'Short Deck');
  assert.equal(corePayload(form('freezeout'), start).format, 'NLH');
  assert.equal(corePayload(form('pko', { game: 'PLO', bounty: 300 }), start).format, 'PLO');
  assert.equal(corePayload(form('aof', { game: 'PLO' }), start).format, 'NLH', "the server refuses an Omaha All-in or Fold");
});

test('Knockout is a third bounty kind: a fixed bounty paid whole, no multi-day', () => {
  const ko = withOption(withOption(form('freezeout', { buyin: 1000 }), 'bounty', true), 'bountyKind', 'knockout');
  assert.equal(ko.type, 'knockout');
  assert.equal(optionsOf(ko).bountyKind, 'knockout');
  const body = corePayload({ ...ko, bounty: 400, multi_day: true }, start);
  assert.equal(body.type, 'knockout');
  assert.equal(body.bounty, 400);
  assert.equal('multi_day' in body, false, 'bounty events are single-day');
  assert.equal(withOption(ko, 'bountyKind', 'pko').type, 'pko');
});

test('Time limit: Freezeout, Re-entry and PKO can add a survival cutoff that ends multi-day', () => {
  assert.equal('time_limit_min' in corePayload(form('freezeout'), start), false, 'off by default');
  const on = withTimeLimit(form('pko', { multi_day: true, late_reg: 20, bounty: 300 }), true);
  assert.deepEqual([on.time_limit_min, on.survival_top_n, on.multi_day], [60, 9, false]);
  const body = corePayload(on, start);
  assert.deepEqual([body.time_limit_min, body.survival_top_n], [60, 9]);
  assert.equal('multi_day' in body, false);
  assert.equal(timeLimitProblem(on), undefined);
  assert.match(timeLimitProblem({ ...on, late_reg: 60 }), /late registration must close before the time limit/i);
  assert.match(timeLimitProblem({ ...on, survival_top_n: 9, max_players: 9 }), /fewer than the 9-player limit/);
  assert.equal(withTimeLimit(on, false).time_limit_min, 0);
  for (const type of ['knockout', 'mystery', 'rebuy_addon', 'nstack', 'satellite', 'shootout', 'aof', 'flipout']) {
    assert.equal(timeLimitAllowed(form(type)), false, type);
    assert.equal('time_limit_min' in corePayload({ ...form(type), time_limit_min: 30 }, start), false, `${type} never sends a time limit`);
  }
});

test('Early Bird: a bonus-chip percent for pre-start registrants that ends multi-day', () => {
  assert.equal('early_bird_pct' in corePayload(form('freezeout'), start), false, 'off by default');
  const on = withEarlyBird(form('reentry', { multi_day: true, reentry_max: 2, starting_stack: 20000 }), true);
  assert.deepEqual([on.early_bird_pct, on.multi_day], [10, false], 'GG\'s usual 10%');
  assert.equal(earlyBirdStack(on), 22000);
  const body = corePayload(on, start);
  assert.equal(body.early_bird_pct, 10);
  assert.equal('multi_day' in body, false);
  assert.equal(withEarlyBird(on, false).early_bird_pct, 0);
  assert.equal(earlyBirdOn(form('satellite', { early_bird_pct: 20 })), true, 'a satellite has a normal stack');
  for (const type of ['nstack', 'shootout', 'aof', 'flipout']) {
    assert.equal('early_bird_pct' in corePayload({ ...form(type), early_bird_pct: 10 }, start), false, `${type} never sends a bonus`);
  }
});

test('Featured Final Table: a switch with hand-count levels that ends multi-day', () => {
  assert.equal('featured_final_table' in corePayload(form('freezeout'), start), false, 'off by default');
  const on = withFeaturedFinalTable(form('nstack', { multi_day: true, fft_hands_per_level: 15 }), true);
  assert.deepEqual([on.featured_final_table, on.multi_day, fftOn(on)], [true, false, true]);
  const body = corePayload(on, start);
  assert.deepEqual([body.featured_final_table, body.fft_hands_per_level], [true, 15]);
  assert.equal('multi_day' in body, false);
  assert.equal(withFeaturedFinalTable(on, false).featured_final_table, false);
  assert.equal(form('freezeout').fft_hands_per_level, 10, 'GG levels every 10 hands by default');
  for (const type of ['satellite', 'shootout', 'aof', 'flipout']) {
    assert.equal('featured_final_table' in corePayload({ ...form(type), featured_final_table: true }, start), false, `${type} never sends it`);
  }
});
