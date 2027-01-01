import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { startServer } from './test-helpers.js';
import { organizerPhaseSettings, satelliteTargetProblem } from './organizer-tournament-types.js';
import { recordPhaseQualifier } from './gg-tournament-catalog.js';

const inHours = (h) => new Date(Date.now() + h * 3_600_000).toISOString();
const base = { economy: 'play_money', buyin: 1000, fee: 100, starting_stack: 10000, table_size: 8 };

test('organizerPhaseSettings validates pair and flight inputs and satelliteTargetProblem blocks Final Day targets', () => {
  const startMs = Date.now() + 3_600_000;
  const finalIso = new Date(startMs + 86_400_000).toISOString();
  assert.equal(organizerPhaseSettings({ type: 'freezeout' }, { organizerId: 1, startMs }), null);
  const pair = organizerPhaseSettings(
    { type: 'freezeout', multi_day: true, final_start_at: finalIso, day1_advance_pct: 20, day1_carry_mode: 'combine' },
    { organizerId: 1, startMs },
  );
  assert.deepEqual(pair, { kind: 'pair', day1_advance_pct: 20, day1_carry_mode: 'combine', final_start_at: finalIso });
  assert.throws(
    () => organizerPhaseSettings({ type: 'satellite', multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /satellites cannot/i,
  );
  for (const type of ['nstack', 'shootout', 'aof', 'flipout']) {
    assert.throws(
      () => organizerPhaseSettings({ type, multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
      /do not support N-Stack, Shootout, All-in or Fold or Flipout/,
    );
  }
  assert.throws(
    () => organizerPhaseSettings({ type: 'shootout', multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /shootout/i,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, time_limit_min: 30, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /do not support a time limit/,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, early_bird_pct: 10, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /do not support an Early Bird bonus/,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, featured_final_table: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /do not support a Featured Final Table/,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'knockout', multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /knockout/i,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'pko', multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /pko or mystery/i,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'mystery', multi_day: true, final_start_at: finalIso }, { organizerId: 1, startMs }),
    /pko or mystery/i,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, final_start_at: new Date(startMs - 1000).toISOString() }, { organizerId: 1, startMs }),
    /after day 1/i,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, final_start_at: finalIso, day1_advance_pct: 60 }, { organizerId: 1, startMs }),
    /5% to 50%/,
  );
  assert.throws(
    () => organizerPhaseSettings({ type: 'freezeout', multi_day: true, final_start_at: finalIso, day1_carry_mode: 'merge' }, { organizerId: 1, startMs }),
    /best or combine/i,
  );
  const finalRow = {
    id: 'home-t-1-final', owner_id: 1, private: 1, play_money: 1, chip_economy: 0,
    status: 'registering', mode: 'STANDARD', phase_type: 'final', ruleset: '', buyin: 1000, fee: 100, start_at: finalIso,
  };
  assert.match(
    satelliteTargetProblem(finalRow, { organizerId: 1, economy: 'play_money', satelliteStart: new Date(startMs).toISOString() }),
    /Final Day/i,
  );
});

test('organizers can host GG phased multi-day events, add Day 1 flights, and qualifiers see and play their auto-started private Final Day', async () => {
  const srv = await startServer({ env: { GGPOKER_TOURNEY_SCHEDULER_MS: '100' } });
  try {
    const owner = await srv.post('/api/auth/register', { body: { login: 'md_owner', nick: 'MDOwner', password: 'Password123!' } });
    const other = await srv.post('/api/auth/register', { body: { login: 'md_other', nick: 'MDOther', password: 'Password123!' } });
    const player = await srv.post('/api/auth/register', { body: { login: 'md_player', nick: 'MDPlayer', password: 'Password123!' } });
    const player2 = await srv.post('/api/auth/register', { body: { login: 'md_player2', nick: 'MDPlayer2', password: 'Password123!' } });
    const host = (token, body) => srv.post('/api/tournaments/host', { token, body });

    // Phased PKO and Mystery Bounty are rejected until funded bounty transfer is supported.
    const badPko = await host(owner.data.token, {
      ...base, type: 'pko', bounty: 500, name: 'Bad Phased PKO', start_at: inHours(3), multi_day: true, final_start_at: inHours(27),
    });
    assert.equal(badPko.status, 400);
    assert.match(badPko.data.error, /pko or mystery/i);
    const badMystery = await host(owner.data.token, {
      ...base, type: 'mystery', bounty: 500, name: 'Bad Phased Mystery', start_at: inHours(3), multi_day: true, final_start_at: inHours(27),
    });
    assert.equal(badMystery.status, 400);
    assert.match(badMystery.data.error, /pko or mystery/i);

    const created = await host(owner.data.token, {
      ...base,
      type: 'reentry',
      reentry_max: 2,
      name: 'Weekend Championship',
      start_at: inHours(3),
      multi_day: true,
      final_start_at: inHours(27),
      day1_advance_pct: 20,
      day1_carry_mode: 'combine',
    });
    assert.equal(created.status, 200, JSON.stringify(created.data));
    assert.ok(created.data.id);
    assert.ok(created.data.final_id);
    assert.ok(created.data.phase_group);

    const mine = (await srv.get('/api/tournaments/host', { token: owner.data.token })).data.tournaments;
    const day1 = mine.find((t) => t.id === created.data.id);
    const finalDay = mine.find((t) => t.id === created.data.final_id);
    assert.equal(day1.phase_type, 'day1');
    assert.equal(day1.payout_curve, 'gg');
    assert.equal(day1.day1_advance_pct, 20);
    assert.equal(day1.day1_carry_mode, 'combine');
    assert.equal(day1.reentry_max, 2);
    assert.equal(finalDay.phase_type, 'final');
    assert.equal(finalDay.phase_group, day1.phase_group);
    assert.equal(finalDay.payout_curve, 'gg');
    assert.equal(finalDay.late_reg, 0);
    assert.equal(finalDay.reentry_max, 0);

    // Direct registration into Final Day is refused.
    const { invite } = (await srv.post(`/api/tournaments/${finalDay.id}/invite`, { token: owner.data.token })).data;
    const directReg = await srv.post(`/api/tournaments/${finalDay.id}/register`, { token: player.data.token, body: { invite } });
    assert.equal(directReg.status, 403);
    assert.match(directReg.data.error, /Day 1 flight/i);

    // Satellites cannot target Final Day directly, but CAN target Day 1.
    const badSat = await host(owner.data.token, { ...base, buyin: 200, fee: 20, type: 'satellite', target_tournament_id: finalDay.id, start_at: inHours(1) });
    assert.equal(badSat.status, 400);
    assert.match(badSat.data.error, /Final Day/i);
    const goodSat = await host(owner.data.token, { ...base, buyin: 200, fee: 20, type: 'satellite', target_tournament_id: day1.id, start_at: inHours(1) });
    assert.equal(goodSat.status, 200, JSON.stringify(goodSat.data));

    // Final Day cannot be deleted while Day 1 flights are still active.
    const delFinal = await srv.del(`/api/tournaments/host/${finalDay.id}`, { token: owner.data.token });
    assert.equal(delFinal.status, 409);
    assert.match(delFinal.data.error, /Day 1/i);

    // Organizer can attach an additional Day 1B flight; another organizer cannot.
    const crossFlight = await host(other.data.token, { ...base, type: 'freezeout', name: 'Hijack 1B', start_at: inHours(5), phase_target_id: finalDay.id });
    assert.equal(crossFlight.status, 400);
    const day1b = await host(owner.data.token, { ...base, type: 'freezeout', name: 'Weekend Championship · Day 1B', start_at: inHours(5), phase_target_id: finalDay.id });
    assert.equal(day1b.status, 200, JSON.stringify(day1b.data));
    assert.equal(day1b.data.phase_group, finalDay.phase_group);

    // Before qualifying, player cannot view the private Final Day.
    const beforeView = await srv.get(`/api/tournaments/${finalDay.id}`, { token: player.data.token });
    assert.equal(beforeView.status, 404);

    // After qualifying from Day 1, players see the private Final Day in the lobby and registered list.
    const db = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db.exec('PRAGMA busy_timeout = 5000');
    try {
      db.prepare("UPDATE tournaments SET status='completed' WHERE id IN (?,?)").run(day1.id, day1b.data.id);
      recordPhaseQualifier(db, {
        phaseGroup: finalDay.phase_group,
        sourceTournamentId: day1.id,
        sourceRun: day1.start_at,
        userId: player.data.user.id,
        nick: player.data.user.nick,
        stack: 42_000,
      });
      recordPhaseQualifier(db, {
        phaseGroup: finalDay.phase_group,
        sourceTournamentId: day1.id,
        sourceRun: day1.start_at,
        userId: player2.data.user.id,
        nick: player2.data.user.nick,
        stack: 38_000,
      });
    } finally { db.close(); }

    const lobbyAfter = await srv.get('/api/tournaments', { token: player.data.token });
    assert.ok(lobbyAfter.data.tournaments.some((t) => t.id === finalDay.id), 'qualified player sees private Final Day in lobby');
    assert.ok(lobbyAfter.data.registered.includes(finalDay.id), 'qualified player gets playable registered flag for Final Day');
    const detailAfter = await srv.get(`/api/tournaments/${finalDay.id}`, { token: player.data.token });
    assert.equal(detailAfter.status, 200);
    const ownerLobby = await srv.get('/api/tournaments', { token: owner.data.token });
    assert.ok(!ownerLobby.data.registered.includes(finalDay.id), 'unqualified owner is not marked registered for Final Day');
    const unqualified = await srv.get(`/api/tournaments/${finalDay.id}`, { token: other.data.token });
    assert.equal(unqualified.status, 404);

    // When the Final Day start time arrives with qualifiers (and entrants=0), the scheduler starts it automatically.
    const db2 = new DatabaseSync(join(srv.dataDir, 'ggpoker.db'));
    db2.exec('PRAGMA busy_timeout = 5000');
    try {
      db2.prepare('UPDATE tournaments SET start_at=? WHERE id=?').run(new Date(Date.now() - 1000).toISOString(), finalDay.id);
    } finally { db2.close(); }

    let startedDetail = null;
    for (let i = 0; i < 30; i += 1) {
      await new Promise((r) => setTimeout(r, 100));
      const check = await srv.get(`/api/tournaments/${finalDay.id}`, { token: player.data.token });
      if (check.data?.tournament?.status === 'running') { startedDetail = check.data; break; }
    }
    assert.ok(startedDetail, 'scheduler auto-starts organizer Final Day from qualified field');
    const runningLobby = await srv.get('/api/tournaments', { token: player.data.token });
    assert.ok(runningLobby.data.registered.includes(finalDay.id), 'qualified player remains playable while Final Day is running');
    const playRes = await srv.post(`/api/tournaments/${finalDay.id}/play`, { token: player.data.token, body: {} });
    assert.equal(playRes.status, 200, JSON.stringify(playRes.data));
    assert.ok(playRes.data.tableId, 'qualified player enters Final Day table via /play');
  } finally {
    await srv.stop();
  }
});
