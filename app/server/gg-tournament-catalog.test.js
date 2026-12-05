import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import {
  installGgTournamentSchema,
  seedGgTournaments,
  buildGgCatalogTemplates,
  ggTournamentDescriptorPatch,
  upsertReentryRecord,
  recordPhaseQualifier,
  loadResolvedPhaseQualifiers,
  recordPhaseFunding,
  phaseFundingTotal,
  phaseRunKey,
  claimPhaseEntries,
  releasePhaseEntries,
  addToPoolOnce,
  recordRunReceipt,
  runReceiptAmount,
  rollIntoPoolOnce,
} from './gg-tournament-catalog.js';

function makeTestDb() {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE tournaments (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      game TEXT DEFAULT 'holdem',
      buyin INTEGER NOT NULL,
      fee INTEGER NOT NULL DEFAULT 0,
      gtd INTEGER NOT NULL DEFAULT 0,
      start_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'registering',
      max_players INTEGER NOT NULL DEFAULT 1000,
      entrants INTEGER NOT NULL DEFAULT 0,
      starting_stack INTEGER NOT NULL DEFAULT 10000,
      blind_speed INTEGER NOT NULL DEFAULT 8,
      late_reg INTEGER NOT NULL DEFAULT 90,
      format TEXT DEFAULT 'NLH',
      mode TEXT DEFAULT 'STANDARD',
      bounty INTEGER DEFAULT 0,
      ticket TEXT DEFAULT '',
      target_tournament_id TEXT,
      banner TEXT DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1,
      owner_id INTEGER,
      private INTEGER NOT NULL DEFAULT 0,
      bomb_pot INTEGER NOT NULL DEFAULT 0,
      play_money INTEGER NOT NULL DEFAULT 0
    );
  `);
  return db;
}

test('seedGgTournaments installs all 15 GGPoker formats idempotently', () => {
  const db = makeTestDb();
  const first = seedGgTournaments(db);
  assert.equal(first, buildGgCatalogTemplates().length);
  assert.equal(first, 15);
  // Second run is strictly idempotent
  assert.equal(seedGgTournaments(db), 0);

  const ids = db.prepare('SELECT id FROM tournaments').all().map((r) => r.id);
  for (const required of [
    'gg-daily-guarantees-nlh',
    'gg-bounty-hunters-pko',
    'gg-ocean-ko-nlh',
    'gg-mystery-bounty-main',
    'gg-phoenix-rebuy',
    'gg-nstack-3',
    'gg-masters-freezeout',
    'gg-omaholic-plo-pko',
    'gg-shootout-6max',
    'gg-daily-flipout',
    'gg-weekender-day1a',
    'gg-weekender-final',
    'gg-step1-aof-shootout',
    'gg-multi-seat-sat',
    'gg-survival-bounty',
  ]) {
    assert.ok(ids.includes(required), `missing ${required}`);
  }
});

test('ggTournamentDescriptorPatch leaves legacy tournaments untouched and configures GG events', () => {
  assert.deepEqual(ggTournamentDescriptorPatch({ id: 'legacy', mode: 'STANDARD', buyin: 100, fee: 10 }), {});

  const db = makeTestDb();
  seedGgTournaments(db);
  const myst = db.prepare("SELECT * FROM tournaments WHERE id='gg-mystery-bounty-main'").get();
  const p = ggTournamentDescriptorPatch(myst);
  assert.equal(p.payoutCurve, 'gg');
  assert.equal(p.mysteryFunded, true);
  assert.equal(p.featuredFinalTable, true);
  assert.equal(p.handForHandEnabled, true);
  assert.equal(p.anteMode, 'bb');
  assert.equal(p.break_sync_min, 55);

  const ocean = db.prepare("SELECT * FROM tournaments WHERE id='gg-ocean-ko-nlh'").get();
  const po = ggTournamentDescriptorPatch(ocean);
  assert.equal(po.progressiveBounty, true);
  assert.equal(po.bountyVariant, 'ocean_ko');
});

test('reentry tracking and phased Day 1 qualifier resolution persist cleanly', () => {
  const db = makeTestDb();
  installGgTournamentSchema(db);
  const r1 = upsertReentryRecord(db, 'gg-daily-guarantees-nlh', 42, { earlyBird: true });
  assert.equal(r1.entries, 1);
  assert.equal(r1.early_bird, 1);
  const r2 = upsertReentryRecord(db, 'gg-daily-guarantees-nlh', 42, { earlyBird: false });
  assert.equal(r2.entries, 2);
  assert.equal(r2.early_bird, 1, 'early bird preserved across re-entry');

  recordPhaseQualifier(db, { phaseGroup: 'weekender-2026', sourceTournamentId: 'day1a', userId: 7, nick: 'Ace', stack: 35_000, bounty: 500 });
  recordPhaseQualifier(db, { phaseGroup: 'weekender-2026', sourceTournamentId: 'day1b', userId: 7, nick: 'Ace', stack: 52_000, bounty: 900 });
  const best = loadResolvedPhaseQualifiers(db, 'weekender-2026', 'best');
  assert.equal(best[0].stack, 52_000);
  const combined = loadResolvedPhaseQualifiers(db, 'weekender-2026', 'combine');
  assert.equal(combined[0].stack, 87_000);
});

test('a new run of a recurring event starts without the last run\'s pool, close time or entry records', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const id = 'gg-phoenix-rebuy';
  db.prepare("UPDATE tournaments SET status='running', extra_prize_pool=8500, registration_closed_at=1796180000000 WHERE id=?").run(id);
  upsertReentryRecord(db, id, 7, { earlyBird: true });
  upsertReentryRecord(db, id, 7, {});
  upsertReentryRecord(db, 'gg-masters-freezeout', 7, { earlyBird: true });
  db.prepare("UPDATE tournaments SET status='completed' WHERE id=?").run(id);
  const finished = db.prepare('SELECT extra_prize_pool, registration_closed_at FROM tournaments WHERE id=?').get(id);
  assert.equal(finished.extra_prize_pool, 8500, 'a finished run keeps its figures for the results');
  // The daily repeat, as recurHouseEvent() writes it.
  db.prepare("UPDATE tournaments SET status='registering', entrants=0 WHERE id=? AND status='completed'").run(id);
  const fresh = db.prepare('SELECT extra_prize_pool, registration_closed_at FROM tournaments WHERE id=?').get(id);
  assert.deepEqual({ ...fresh }, { extra_prize_pool: 0, registration_closed_at: 0 });
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tournament_reentries WHERE tournament_id=?').get(id).n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM tournament_reentries WHERE tournament_id='gg-masters-freezeout'").get().n, 1,
    'other events are untouched');
});

test('Day 1 prize funding is held per flight run and cannot be counted twice', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const group = 'weekender-2026';
  assert.equal(phaseFundingTotal(db, group), 0);
  recordPhaseFunding(db, { phaseGroup: group, sourceTournamentId: 'gg-weekender-day1a', sourceRun: '2026-12-02T18:00:00.000Z', amount: 80_000 });
  recordPhaseFunding(db, { phaseGroup: group, sourceTournamentId: 'gg-weekender-day1a', sourceRun: '2026-12-02T18:00:00.000Z', amount: 80_000 });
  assert.equal(phaseFundingTotal(db, group), 80_000, 'the same conclusion recorded again changes nothing');
  recordPhaseFunding(db, { phaseGroup: group, sourceTournamentId: 'gg-weekender-day1a', sourceRun: '2026-12-03T18:00:00.000Z', amount: 40_000 });
  assert.equal(phaseFundingTotal(db, group), 120_000, 'a second flight adds to the final');
  assert.equal(phaseFundingTotal(db, 'other-group'), 0);
});

test('a final keeps what it started with; what Day 1 flights add while it runs waits for the next final', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const group = 'weekender-2026';
  const firstFinal = phaseRunKey({ id: 'gg-weekender-final', start_at: '2026-12-04T18:00:00.000Z' });
  const nextFinal = phaseRunKey({ id: 'gg-weekender-final', start_at: '2026-12-11T18:00:00.000Z' });
  const flight = 'gg-weekender-day1a';
  recordPhaseFunding(db, { phaseGroup: group, sourceTournamentId: flight, sourceRun: '2026-12-02T18:00:00.000Z', amount: 80_000 });
  recordPhaseQualifier(db, { phaseGroup: group, sourceTournamentId: flight, sourceRun: '2026-12-02T18:00:00.000Z', userId: 7, nick: 'Ace', stack: 35_000 });

  // The final starts: it takes everything waiting for it.
  claimPhaseEntries(db, group, firstFinal);
  assert.equal(phaseFundingTotal(db, group, firstFinal), 80_000);
  assert.deepEqual(loadResolvedPhaseQualifiers(db, group, 'best', firstFinal).map((q) => [q.userId, q.stack]), [[7, 35_000]]);
  assert.equal(phaseFundingTotal(db, group), 0, 'nothing is left waiting');

  // While it runs, the same flight plays again on a later day: more money, and the same player qualifies again.
  recordPhaseFunding(db, { phaseGroup: group, sourceTournamentId: flight, sourceRun: '2026-12-05T18:00:00.000Z', amount: 40_000 });
  recordPhaseQualifier(db, { phaseGroup: group, sourceTournamentId: flight, sourceRun: '2026-12-05T18:00:00.000Z', userId: 7, nick: 'Ace', stack: 61_000 });
  recordPhaseQualifier(db, { phaseGroup: group, sourceTournamentId: flight, sourceRun: '2026-12-05T18:00:00.000Z', userId: 9, nick: 'Bea', stack: 20_000 });
  assert.equal(phaseFundingTotal(db, group, firstFinal), 80_000, 'the running final still pays what it started with');
  assert.deepEqual(loadResolvedPhaseQualifiers(db, group, 'best', firstFinal).map((q) => [q.userId, q.stack]), [[7, 35_000]],
    'and seats who it started with, on the stack they qualified with');

  // The final ends: only what it took is cleared.
  releasePhaseEntries(db, group, firstFinal);
  assert.equal(phaseFundingTotal(db, group, firstFinal), 0);
  assert.equal(phaseFundingTotal(db, group), 40_000, 'the later flight\'s money is still there');
  assert.deepEqual(loadResolvedPhaseQualifiers(db, group, 'best').map((q) => [q.userId, q.stack]), [[7, 61_000], [9, 20_000]]);

  claimPhaseEntries(db, group, nextFinal);
  assert.equal(phaseFundingTotal(db, group, nextFinal), 40_000);
  assert.equal(loadResolvedPhaseQualifiers(db, group, 'best', nextFinal).length, 2);
});

test('money rolled into a prize pool is added once per run, however often it is applied', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const id = 'gg-survival-bounty';
  const extra = () => Number(db.prepare('SELECT COALESCE(extra_prize_pool, 0) n FROM tournaments WHERE id=?').get(id).n);
  const before = extra();
  const run = '2026-12-03T18:00:00.000Z';

  assert.equal(addToPoolOnce(db, { tournamentId: id, run, kind: 'survival-rollover', amount: 500 }), true);
  assert.equal(extra(), before + 500);
  // The server stopped before the room was saved; the restored room takes the cutoff again.
  assert.equal(addToPoolOnce(db, { tournamentId: id, run, kind: 'survival-rollover', amount: 500 }), false);
  assert.equal(extra(), before + 500, 'the eliminated players\' bounties are in the pool once');

  assert.equal(addToPoolOnce(db, { tournamentId: id, run: '2026-12-04T18:00:00.000Z', kind: 'survival-rollover', amount: 300 }), true,
    'the next day\'s run is a new run');
  assert.equal(extra(), before + 800);
});

test('a run receipt keeps the first amount recorded for its key', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const key = { tournamentId: 'gg-ocean-ko-nlh', run: '2026-12-03T18:00:00.000Z', kind: 'ocean:pko:gg-ocean-ko-nlh:7:1' };
  assert.equal(runReceiptAmount(db, key), null, 'nothing drawn yet');
  assert.equal(recordRunReceipt(db, { ...key, amount: 250 }), true);
  assert.equal(recordRunReceipt(db, { ...key, amount: 999 }), false, 'a second draw for the same knockout is not recorded');
  assert.equal(runReceiptAmount(db, key), 250);
  assert.equal(runReceiptAmount(db, { ...key, run: '2026-12-04T18:00:00.000Z' }), null, 'another run has its own receipts');
});

test('a rollover reports the same pool growth when it is applied again after a restart', () => {
  const db = makeTestDb();
  seedGgTournaments(db);
  const id = 'gg-survival-bounty';
  const run = '2026-12-03T18:00:00.000Z';
  // A pool with a guarantee: collected money below it does not show.
  const collected = 30_000;
  const poolOf = () => Math.max(30_400, collected + Number(db.prepare('SELECT COALESCE(extra_prize_pool, 0) n FROM tournaments WHERE id=?').get(id).n));
  const before = poolOf();

  const first = rollIntoPoolOnce(db, { tournamentId: id, run, kind: 'survival-rollover', amount: 1_000, places: 3, poolOf });
  assert.deepEqual(first, { pool: 31_000, grewBy: 31_000 - before, places: 3 }, 'the guarantee absorbs part of the rolled bounties');
  // The room is restored from before the cutoff and takes it again: the pool is already larger.
  // Prizes the first cutoff paid were worked out for three places, so that count is kept too.
  const again = rollIntoPoolOnce(db, { tournamentId: id, run, kind: 'survival-rollover', amount: 1_000, places: 4, poolOf });
  assert.deepEqual(again, first, 'the same growth and places are reported, not none');
});
