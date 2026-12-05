// The organizer builder's core tournament types: each becomes a GG-engine event with the same
// columns our seeded GG events use, and unsupported economy/type combinations are refused.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ORGANIZER_TOURNAMENT_TYPES, organizerTypeSupport, organizerTournamentColumns, satelliteTargetProblem,
} from './organizer-tournament-types.js';
import { ggTournamentDescriptorPatch } from './gg-tournament-catalog.js';

const base = { buyin: 1000, fee: 100, starting_stack: 10000, table_size: 8 };
const columns = (type, extra = {}, economy = 'play_money') => organizerTournamentColumns({ type, ...base, ...extra }, { economy });

test('the builder offers the six core types, N-Stack, Shootout and All-in or Fold', () => {
  assert.deepEqual(Object.keys(ORGANIZER_TOURNAMENT_TYPES), ['freezeout', 'reentry', 'rebuy_addon', 'pko', 'mystery', 'satellite', 'nstack', 'shootout', 'aof']);
});

test('every core type runs on the GG engine with GG final stages', () => {
  for (const type of ['freezeout', 'reentry', 'rebuy_addon', 'pko', 'mystery', 'nstack']) {
    const extra = type === 'reentry' ? { reentry_max: 2 } : type === 'rebuy_addon' ? { rebuy_max: 3, rebuy_until_level: 6, addon_chips: 15000 } : type === 'pko' || type === 'mystery' ? { bounty: 400 } : {};
    const c = columns(type, extra);
    assert.equal(c.payout_curve, 'gg', type);
    assert.equal(c.structure_type, 'regular', type);
    assert.equal(c.hand_for_hand, 1, type);
    assert.equal(c.late_reg_itm_close, 1, type);
    assert.equal(c.break_every_min, 60, type);
    assert.equal(c.break_sync_min, 55, type);
    assert.equal(c.seats_per_table, 8, type);
    assert.equal(ggTournamentDescriptorPatch({ ...base, ...c, start_at: new Date().toISOString() }).payoutCurve, 'gg', type);
  }
});

test('freezeout has no reloads and re-entry keeps its limit', () => {
  const f = columns('freezeout', { reentry_max: 3, rebuy_max: 2 });
  assert.equal(f.mode, 'STANDARD');
  assert.equal(f.reentry_max, 0);
  assert.equal(f.rebuy_max, 0);
  assert.equal(columns('reentry', { reentry_max: 2 }).reentry_max, 2);
  assert.equal(columns('reentry', { reentry_max: 'unlimited' }).reentry_max, -1);
  assert.throws(() => columns('reentry', {}), /re-entries/i);
});

test('rebuy with add-on prices rebuys and the add-on, defaulting to the buy-in and stack', () => {
  const c = columns('rebuy_addon', { rebuy_max: -1, rebuy_until_level: 6, addon_chips: 20000, addon_cost: 500, addon_fee: 50 });
  assert.equal(c.rebuy_max, -1);
  assert.equal(c.rebuy_until_level, 6);
  assert.equal(c.rebuy_cost, 1000);
  assert.equal(c.rebuy_chips, 10000);
  assert.deepEqual([c.addon_cost, c.addon_fee, c.addon_chips], [500, 50, 20000]);
  const d = ggTournamentDescriptorPatch({ ...base, ...c, start_at: new Date().toISOString() });
  assert.equal(d.rebuyMax, -1);
  assert.equal(d.addonChips, 20000);
  assert.throws(() => columns('rebuy_addon', { rebuy_max: 0 }), /rebuys/i);
  assert.throws(() => columns('rebuy_addon', { rebuy_max: 2, rebuy_until_level: 0 }), /level/i);
});

test('rebuy and add-on amounts stay inside the bounds the table engine accepts', () => {
  const rebuy = { rebuy_max: 2, rebuy_until_level: 6 };
  for (const field of ['addon_chips', 'addon_fee', 'addon_cost', 'rebuy_cost', 'rebuy_chips']) {
    assert.throws(() => columns('rebuy_addon', { ...rebuy, addon_chips: 1000, [field]: 9_000_000_001 }), /between 0 and 9,000,000,000/, field);
  }
  const max = columns('rebuy_addon', { ...rebuy, addon_chips: 9_000_000_000, addon_fee: 9_000_000_000 });
  const d = ggTournamentDescriptorPatch({ ...base, ...max, start_at: new Date().toISOString() });
  assert.equal(d.addonChips, 9_000_000_000);
});

test('a paid rebuy event refuses a zero rebuy price instead of charging the buy-in', () => {
  const rebuy = { rebuy_max: 2, rebuy_until_level: 6 };
  assert.throws(() => columns('rebuy_addon', { ...rebuy, rebuy_cost: 0 }), /more than 0/i);
  assert.equal(organizerTournamentColumns({ type: 'rebuy_addon', ...base, buyin: 0, ...rebuy, rebuy_cost: 0 }).rebuy_cost, 0);
});

test('PKO is a progressive bounty inside the buy-in, Mystery a funded envelope pool', () => {
  const p = columns('pko', { bounty: 400 });
  assert.equal(p.mode, 'BOUNTY');
  assert.equal(p.bounty_variant, 'pko');
  assert.equal(p.bounty, 400);
  const pd = ggTournamentDescriptorPatch({ ...base, ...p, start_at: new Date().toISOString() });
  assert.equal(pd.progressiveBounty, true);
  assert.equal(pd.bounty, 400);
  const m = columns('mystery', { bounty: 500 });
  assert.equal(m.mode, 'MYSTERY');
  assert.equal(m.bounty_variant, '');
  assert.equal(ggTournamentDescriptorPatch({ ...base, ...m, start_at: new Date().toISOString() }).mysteryFunded, true);
  assert.throws(() => columns('pko', { bounty: 1000 }), /bounty/i, 'the bounty must be less than the buy-in');
  assert.throws(() => columns('mystery', { bounty: 0 }), /bounty/i);
});

test('bounty events can allow re-entry', () => {
  assert.equal(columns('pko', { bounty: 400, reentry_max: 2 }).reentry_max, 2);
  assert.equal(columns('mystery', { bounty: 400 }).reentry_max, 0);
});

test('a satellite ends when the seats are won and pays the target buy-in', () => {
  const target = { id: 'home-t-1-x', name: 'Friday Main', buyin: 2000, fee: 200 };
  const s = organizerTournamentColumns({ type: 'satellite', ...base, buyin: 200, fee: 20 }, { economy: 'play_money', target });
  assert.equal(s.mode, 'SATELLITE');
  assert.equal(s.target_tournament_id, 'home-t-1-x');
  assert.equal(s.target_buyin, 2200);
  assert.equal(s.satellite_auto_end, 1);
  assert.equal(s.ticket, 'Friday Main');
  assert.equal(s.structure_type, 'turbo');
  assert.throws(() => organizerTournamentColumns({ type: 'satellite', ...base }, { economy: 'play_money' }), /target/i);
});

test('speed picks the GG structure', () => {
  assert.equal(columns('freezeout', { speed: 'turbo' }).structure_type, 'turbo');
  assert.equal(columns('freezeout', { speed: 'hyper' }).structure_type, 'hyper');
  assert.equal(columns('freezeout', { speed: 'slow' }).structure_type, 'slow');
  assert.throws(() => columns('freezeout', { speed: 'aof_step' }), /speed/i);
});

test('Cash Chip events refuse reload types and reloads; Play Money allows all six', () => {
  const pm = organizerTypeSupport('play_money');
  assert.ok(Object.values(pm).every((s) => s.supported));
  const chips = organizerTypeSupport('organizer');
  assert.equal(chips.freezeout.supported, true);
  assert.equal(chips.pko.supported, true);
  assert.equal(chips.mystery.supported, true);
  assert.equal(chips.satellite.supported, false, 'a won Cash Chip seat needs funding rules first');
  assert.equal(chips.reentry.supported, false);
  assert.equal(chips.rebuy_addon.supported, false);
  assert.equal(chips.nstack.supported, false, 'Cash Chip reserve stacks stay closed');
  assert.equal(chips.shootout.supported, false, 'Cash Chip shootouts stay closed');
  assert.equal(chips.aof.supported, false, 'Cash Chip All-in or Fold stays closed');
  assert.match(chips.reentry.reason, /Cash Chip/);
  assert.throws(() => columns('reentry', { reentry_max: 2 }, 'organizer'), /Cash Chip/);
  assert.throws(() => columns('pko', { bounty: 400, reentry_max: 2 }, 'organizer'), /Cash Chip/);
  assert.throws(() => columns('nope'), /type/i);
});

test('a satellite target must be the same organizer, economy and a later open event', () => {
  const now = Date.parse('2026-12-10T10:00:00Z');
  const start = '2026-12-10T12:00:00Z';
  const ok = { id: 't', buyin: 100, fee: 0, owner_id: 7, private: 1, play_money: 1, chip_economy: 0, status: 'registering', mode: 'STANDARD', start_at: '2026-12-10T14:00:00Z' };
  const check = (target, economy = 'play_money') => satelliteTargetProblem(target, { organizerId: 7, economy, satelliteStart: start, now });
  assert.equal(check(ok), null);
  assert.match(check({ ...ok, buyin: 0, fee: 0 }), /positive/i);
  assert.equal(check({ ...ok, buyin: 0, fee: 10 }), null);
  assert.match(check(null), /not found/i);
  assert.match(check({ ...ok, owner_id: 8 }), /your own/i);
  assert.match(check({ ...ok, private: 0 }), /your own/i);
  assert.match(check({ ...ok, play_money: 0 }), /economy/i);
  assert.match(check({ ...ok, status: 'running' }), /registering/i);
  assert.match(check({ ...ok, mode: 'SATELLITE' }), /satellite/i);
  assert.match(check({ ...ok, start_at: '2026-12-10T11:00:00Z' }), /after/i);
  // Seat redemption only admits regular Hold'em, so a Short Deck Bounty target could never redeem.
  assert.match(check({ ...ok, ruleset: 'play_short_deck_pko' }), /regular hold'em/i);
});

test('re-entry needs late registration, since re-entries close when it does', () => {
  assert.throws(() => columns('reentry', { reentry_max: 2, late_reg: 0 }), /late registration/i);
  assert.throws(() => columns('pko', { bounty: 400, reentry_max: 1, late_reg: 0 }), /late registration/i);
  assert.equal(columns('reentry', { reentry_max: 2, late_reg: 30 }).reentry_max, 2);
  assert.equal(columns('pko', { bounty: 400, late_reg: 0 }).reentry_max, 0);
});

test('a satellite needs a paid buy-in and a field that can fund one seat', () => {
  const target = { id: 'home-t-1-x', name: 'Friday Main', buyin: 2000, fee: 200 };
  const sat = (extra) => organizerTournamentColumns({ type: 'satellite', ...base, ...extra }, { economy: 'play_money', target });
  assert.throws(() => sat({ buyin: 0, fee: 0 }), /buy-in/i);
  // 2,200 seat / 100 buy-in = 22 entries, more than a 20-player cap.
  assert.throws(() => sat({ buyin: 100, fee: 10, max_players: 20 }), /22 entries/);
  assert.equal(sat({ buyin: 100, fee: 10, max_players: 22 }).target_buyin, 2200);
  assert.equal(sat({ buyin: 100, fee: 10 }).target_buyin, 2200);
  assert.equal(sat({ buyin: 100, fee: 10, max_players: 20, reentry_max: 2 }).reentry_max, 2);
});

test('N-Stack is a freezeout whose players choose 1 to N stacks, reserves added at late registration close', () => {
  const c = columns('nstack', { n_stacks: 3 });
  assert.equal(c.mode, 'STANDARD');
  assert.equal(c.n_stacks, 3);
  assert.equal(c.reentry_max, 0);
  assert.equal(c.rebuy_max, 0);
  assert.equal(columns('nstack').n_stacks, 3, 'GG\'s usual three stacks by default');
  assert.equal(columns('nstack', { n_stacks: 5 }).n_stacks, 5);
  assert.throws(() => columns('nstack', { n_stacks: 1 }), /stacks/);
  assert.throws(() => columns('nstack', { n_stacks: 6 }), /stacks/);
  assert.throws(() => columns('nstack', { n_stacks: 2.5 }), /stacks/);
  assert.equal(columns('freezeout').n_stacks, 1, 'other types start with one stack');
  assert.equal(ggTournamentDescriptorPatch({ ...base, ...c, start_at: new Date().toISOString() }).nStacks, 3);
});

test('Shootout: each table plays to one winner, with no late registration or re-entry', () => {
  const c = columns('shootout', { late_reg: 60, reentry_max: 2, table_size: 6 });
  assert.equal(c.mode, 'SHOOTOUT');
  assert.equal(c.late_reg, 0, 'GG shootouts close registration at the start');
  assert.equal(c.reentry_max, 0);
  assert.equal(c.n_stacks, 1);
  assert.equal(c.seats_per_table, 6);
  assert.equal(c.final_table_seats, 6, 'the final round is one table of the same size');
  assert.equal(c.payout_curve, 'gg');
  const patch = ggTournamentDescriptorPatch({ ...base, ...c, start_at: new Date().toISOString() });
  assert.equal(patch.payoutCurve, 'gg');
});

test('All-in or Fold: GG 8-big-blind start, blinds up every hand, no ante or late registration', () => {
  const c = columns('aof', { late_reg: 60, starting_stack: 10000, speed: 'regular', table_size: 6 });
  assert.equal(c.mode, 'STANDARD');
  assert.equal(c.game, 'aof', 'the table allows only all-in or fold');
  assert.equal(c.format, 'NLH');
  assert.equal(c.structure_type, 'aof_step');
  assert.equal(c.starting_stack, 80, '8 big blinds at the ladder\'s 5/10 start');
  assert.equal(c.late_reg, 0);
  assert.equal(c.reentry_max, 0);
  assert.equal(c.break_every_min, 0, 'hands are seconds long; there are no breaks');
  const patch = ggTournamentDescriptorPatch({ ...base, ...c, start_at: new Date().toISOString() });
  assert.equal(patch.aofTournament, true);
  assert.equal(patch.levelEveryHands, 1);
  assert.equal(patch.anteMode, 'none');
});

test("Game: every type deals Hold'em unless the organizer picks Pot-Limit Omaha", () => {
  assert.deepEqual([columns('freezeout').format, columns('freezeout').game], ['NLH', 'holdem']);
  for (const type of ['freezeout', 'reentry', 'pko', 'mystery', 'nstack', 'shootout']) {
    const c = columns(type, { format: 'PLO', bounty: 300, reentry_max: 2, late_reg: 30 });
    assert.deepEqual([c.format, c.game], ['PLO', 'omaha'], `${type} can be Pot-Limit Omaha`);
  }
  for (const type of ['freezeout', 'pko', 'shootout']) {
    const c = columns(type, { format: 'Short Deck', bounty: 300 });
    assert.deepEqual([c.format, c.game], ['Short Deck', 'shortdeck'], `${type} can be Short Deck`);
  }
  assert.deepEqual([columns('reentry', { format: 'PLO-5', reentry_max: 2, late_reg: 30 }).format, columns('reentry', { format: 'PLO-5', reentry_max: 2, late_reg: 30 }).game], ['PLO-5', 'omaha5']);
  assert.throws(() => columns('freezeout', { format: 'Razz' }), /hold'em, plo, plo-5 or short deck/i);
  assert.throws(() => columns('aof', { format: 'PLO-5' }), /all-in or fold is hold'em only/i);
  assert.throws(() => columns('aof', { format: 'Short Deck' }), /all-in or fold is hold'em only/i);
  assert.throws(() => columns('aof', { format: 'PLO' }), /all-in or fold is hold'em only/i);
  assert.equal(columns('aof').format, 'NLH');
});
