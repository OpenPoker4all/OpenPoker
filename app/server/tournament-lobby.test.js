import test from 'node:test';
import assert from 'node:assert/strict';
import { blindStructure, lateRegistration, tournamentLobby } from './tournament-lobby.js';
import { MAX_TOURNAMENT_LEVEL } from './tournament-blinds.js';

const START = Date.parse('2026-11-14T18:00:00Z');
const base = {
  id: 't1', status: 'registering', start_at: new Date(START).toISOString(),
  starting_stack: 10000, blind_speed: 8, late_reg: 90, entrants: 3,
};

/** A minimal stand-in for TournamentRoom with two flights. */
function fakeRoom({ level = 3, levelStartedAt = START + 16 * 60000 } = {}) {
  const flights = [
    { id: 'tourney-t1', index: 1, players: [{ id: 1, nick: 'Ana', stack: 30000, isBot: false }, { id: -5, nick: 'Bot5', stack: 5000, isBot: true }] },
    { id: 'tourney-t1-1', index: 2, players: [{ id: 2, nick: 'Bo', stack: 12000, isBot: false }] },
  ];
  return {
    seats: 6,
    tournament: { level, levelStartedAt, blindEvery: 8, baseSb: 100, baseBb: 200 },
    flightState: () => flights,
    alivePlayers: () => flights.flatMap((f) => f.players.map((p) => ({ ...p, index: f.index }))),
  };
}

test('blind structure follows the server curve: 100 big blinds deep with a level-two BB ante', () => {
  const levels = blindStructure(base);
  assert.equal(levels.length, MAX_TOURNAMENT_LEVEL);
  assert.deepEqual(levels[0], { level: 1, sb: 50, bb: 100, ante: 0, minutes: 8 });
  assert.deepEqual(levels[1], { level: 2, sb: 65, bb: 125, ante: 125, minutes: 8 });
  assert.equal(levels[2].bb, 150);
});

test('hyper events honor short numeric level durations', () => {
  assert.equal(blindStructure({ ...base, blind_speed: 2 })[0].minutes, 2);
  assert.equal(blindStructure({ ...base, blind_speed: 0 })[0].minutes, 10);
});

test('late registration closes late_reg minutes after the start, during the matching level', () => {
  const late = lateRegistration(base, START + 60_000);
  assert.equal(late.endsAt, START + 90 * 60000);
  assert.equal(late.closesAtLevel, 11); // 85 playing minutes after the break
  assert.equal(late.open, true);
  assert.equal(lateRegistration(base, START + 91 * 60000).open, false);
});

test('a locked final-table deal closes the lobby entry action immediately', () => {
  const room = { dealLocksPool: () => true, alivePlayers: () => [], flightState: () => [] };
  const lobby = tournamentLobby({ t: { ...base, status: 'running' }, room, now: START + 10 * 60000 });
  assert.equal(lobby.lateReg.open, false);
});

test('a registering event lists its registrants at the starting stack', () => {
  const lobby = tournamentLobby({
    t: base, room: null, now: START - 60000,
    registrants: [{ id: 1, nick: 'Ana', country: 'ro' }, { id: 2, nick: 'Bo', country: null }],
  });
  assert.equal(lobby.clock, null);
  assert.deepEqual(lobby.players.map((p) => [p.rank, p.nick, p.country, p.stack]), [[1, 'Ana', 'RO', 10000], [2, 'Bo', '', 10000]]);
  assert.deepEqual(lobby.stacks, { starting: 10000, largest: 10000, average: 10000, smallest: 10000 });
  assert.deepEqual(lobby.tables, []);
  assert.equal(lobby.structure.length, MAX_TOURNAMENT_LEVEL);
});

test('a running event ranks live players by chips and reports the blind clock', () => {
  const room = fakeRoom();
  const lobby = tournamentLobby({
    t: { ...base, status: 'running' }, room, now: START + 20 * 60000,
    registrants: [], countryOf: (id) => (id === 1 ? 'DE' : ''),
  });
  assert.deepEqual(lobby.players.map((p) => [p.rank, p.nick, p.stack, p.table, p.isBot]), [
    [1, 'Ana', 30000, 1, false], [2, 'Bo', 12000, 2, false], [3, 'Bot5', 5000, 1, true],
  ]);
  assert.equal(lobby.players[0].country, 'DE');
  assert.deepEqual(lobby.stacks, { starting: 10000, largest: 30000, average: 15667, smallest: 5000 });
  assert.deepEqual(lobby.clock, {
    level: 3, sb: 150, bb: 300, ante: 0,
    next: { level: 4, sb: 190, bb: 380, ante: 0 },
    levelEndsAt: START + 24 * 60000, minutes: 8,
  });
  assert.deepEqual(lobby.tables, [
    { index: 1, id: 'tourney-t1', players: 2, seats: 6, largest: 30000, smallest: 5000 },
    { index: 2, id: 'tourney-t1-1', players: 1, seats: 6, largest: 12000, smallest: 12000 },
  ]);
});

test('the last level has no next level', () => {
  const lobby = tournamentLobby({ t: { ...base, status: 'running' }, room: fakeRoom({ level: MAX_TOURNAMENT_LEVEL }), now: START, registrants: [] });
  assert.equal(lobby.clock.next, null);
});

test('running Flip Go retains paid finishers without reducing live stack statistics', () => {
  const room = fakeRoom();
  room.finished = [
    {id:4,nick:'Fourth',place:4,payout:200,privateCards:['As','Ah']},
    {id:5,nick:'Fifth',place:5,payout:100},
  ];
  const lobby=tournamentLobby({t:{...base,status:'running',ruleset:'play_flip_go'},room,countryOf:id=>id===4?'ro':''});
  assert.deepEqual(lobby.players.map(p=>[p.id,p.rank,p.finished||false,p.payout]),[
    [1,1,false,undefined],[2,2,false,undefined],[-5,3,false,undefined],[4,4,true,200],[5,5,true,100],
  ]);
  assert.equal(lobby.players[3].country,'RO');
  assert.equal(lobby.players[3].table,null);
  assert.equal(lobby.players[3].stack,0);
  assert.equal(lobby.players[3].privateCards,undefined);
  assert.deepEqual(lobby.stacks,{starting:10000,largest:30000,average:15667,smallest:5000});
});

test('a completed event with no room shows no clock and no players', () => {
  const lobby = tournamentLobby({ t: { ...base, status: 'completed' }, room: null, now: START, registrants: [] });
  assert.equal(lobby.clock, null);
  assert.deepEqual(lobby.players, []);
  assert.equal(lobby.stacks, null);
});

test('GET /api/tournaments/:id returns the lobby view with registrants', async () => {
  const { startServer } = await import('./test-helpers.js');
  const srv = await startServer();
  try {
    const admin = await srv.login('admin', 'admin123');
    const created = await srv.post('/api/admin/tournaments', {
      token: admin,
      body: { id: 'lobby-view', name: 'Lobby view', buyin: 0, fee: 0, gtd: 0, start_at: new Date(Date.now() + 3600_000).toISOString(),
        status: 'registering', max_players: 100, starting_stack: 10000, blind_speed: 8, late_reg: 90, break_every_min: 30, break_len_min: 4 },
    });
    assert.equal(created.status, 200);
    const reg = await srv.post('/api/auth/register', { body: { login: 'lobby_viewer', nick: 'Lobby Viewer', password: 'secret12' } });
    assert.equal((await srv.post('/api/tournaments/lobby-view/register', { token: reg.data.token })).status, 200);
    const r = await srv.get('/api/tournaments/lobby-view');
    assert.equal(r.status, 200);
    assert.equal(r.data.structure[0].bb, 100);
    assert.equal(r.data.lateReg.closesAtLevel, 10);
    assert.deepEqual(r.data.players.map((p) => [p.rank, p.nick, p.stack]), [[1, 'Lobby Viewer', 10000]]);
    assert.equal(r.data.clock, null);
    srv.makeDue('lobby-view');
    assert.equal((await srv.post('/api/tournaments/lobby-view/play', { token: reg.data.token })).status, 200);
    const live = (await srv.get('/api/tournaments/lobby-view')).data;
    assert.equal(live.structure[1].ante, live.structure[1].bb);
    assert.ok(Math.abs(live.breaks.nextBreakAt - Date.now() - 26 * 60000) < 10000);
  } finally { await srv.stop(); }
});

test('tournament tables deal the advertised format, not always Hold\'em', async () => {
  const { tournamentGame } = await import('./tournament-lobby.js');
  assert.equal(tournamentGame({ format: 'PLO', game: 'holdem' }), 'omaha');
  assert.equal(tournamentGame({ format: 'Short Deck', game: 'holdem' }), 'shortdeck');
  assert.equal(tournamentGame({ format: 'PLO-5', game: 'holdem' }), 'omaha5', 'PLO-5 deals five hole cards');
  assert.equal(tournamentGame({ format: 'PLO-6', game: 'holdem' }), 'omaha6', 'PLO-6 deals six hole cards');
  assert.equal(tournamentGame({ format: 'NLH', game: 'holdem' }), 'holdem');
  assert.equal(tournamentGame({ format: '', game: 'omaha' }), 'omaha');
  assert.equal(tournamentGame({}), 'holdem');
});

test('Flip Go structure advertises the same five-minute blinds and antes as gameplay',()=>{
 const t={ruleset:'play_flip_go',chip_economy:0,starting_stack:1000,blind_speed:8,status:'completed'};
 const {structure}=tournamentLobby({t});
 assert.equal(structure.length,62);assert.deepEqual(structure[0],{level:1,sb:100,bb:200,ante:25,minutes:5});
 assert.deepEqual(structure[2],{level:3,sb:150,bb:300,ante:40,minutes:5});
});

test('a running Go lobby keeps levels beyond the generic twenty-level cap',()=>{
 const t={...base,ruleset:'play_flip_go',chip_economy:0,status:'running'};
 const room=fakeRoom({level:25});
 Object.assign(room.tournament,{flipGoLevels:true,blindEvery:5});
 const {clock}=tournamentLobby({t,room});
 assert.equal(clock.level,25);assert.equal(clock.sb,20000);assert.equal(clock.ante,5000);
 assert.deepEqual(clock.next,{level:26,sb:25000,bb:50000,ante:6000});
});

test('Regular, Turbo and Hyper preserve the event stack with distinct depths and ladders', () => {
  const structures = [10, 5, 2].map(blind_speed => blindStructure({ ...base, starting_stack: 30000, blind_speed }));
  assert.deepEqual(structures.map(s => 30000 / s[0].bb), [100, 75, 50]);
  for (const rows of structures) {
    assert.ok(rows.every((r, i) => i === 0 || (r.bb > rows[i-1].bb && r.ante === r.bb)));
    assert.ok(rows.every(r => r.sb % 5 === 0 && r.bb % 5 === 0));
  }
});

test('a running PKO reports the highest bounty in play across the whole field, as GG does', () => {
  const room = fakeRoom();
  const heads = { 1: 750, [-5]: 500, 2: 1125 };
  room.tournament.progressiveBounty = true;
  room.tableOf = (id) => ({ seatOf: () => ({ player: { bounty: heads[id] } }) });
  const lobby = tournamentLobby({ t: { ...base, status: 'running', mode: 'BOUNTY', bounty: 500 }, room, now: START + 20 * 60000, registrants: [] });
  assert.deepEqual(lobby.bounties, { highest: 1125, inPlay: 2375 });
});

test('events without progressive bounties report no bounty figures', () => {
  const lobby = tournamentLobby({ t: { ...base, status: 'running' }, room: fakeRoom(), now: START + 20 * 60000, registrants: [] });
  assert.equal(lobby.bounties, undefined);
});

test("the lobby states an event's minimum field, an organizer satellite's included", () => {
  assert.equal(tournamentLobby({ t: base, room: null, now: START - 60000 }).minPlayers, 2);
  const sat = { ...base, mode: 'SATELLITE', owner_id: 7, buyin: 100, target_buyin: 1100 };
  assert.equal(tournamentLobby({ t: sat, room: null, now: START - 60000 }).minPlayers, 11);
});

test('the legacy table vote closes entry for its entire lifetime', () => {
  for (const status of ['voting', 'settling', 'made']) {
    const room = { ...fakeRoom(), deal: { status } };
    const lobby = tournamentLobby({ t: { ...base, status: 'running' }, room, now: START + 10 * 60000 });
    assert.equal(lobby.lateReg.open, false, status);
  }
  assert.equal(lateRegistration(base, START + 90 * 60000).open, false);
});

test('the lobby uses the synchronized break instead of starting another break relative to kickoff', () => {
  const t = { ...base, status: 'running', payout_curve: 'gg', start_at: new Date(START + 15 * 60000).toISOString(),
    break_every_min: 60, break_len_min: 5, break_sync_min: 55 };
  const at = minute => tournamentLobby({ t, room: fakeRoom(), now: START + minute * 60000 }).breaks;
  assert.equal(at(54).nextBreakAt, START + 55 * 60000);
  assert.equal(at(56).onBreak, true);
  assert.equal(at(56).breakEndsAt, START + 60 * 60000);
  assert.equal(at(71).onBreak, false);
});

test('the lobby clock distinguishes hand levels and operator pauses from timed levels', () => {
  const room = fakeRoom();
  const clock = () => tournamentLobby({ t: { ...base, status: 'running' }, room, now: START + 20 * 60000 }).clock;
  room.tournament.adminPaused = true;
  room.tournament.adminPausedAt = START + 18 * 60000;
  assert.equal(clock().pausedAt, room.tournament.adminPausedAt);
  room.tournament.adminPaused = false;
  room.tournament.levelEveryHands = 10;
  room.tournament.levelHandBase = 20;
  room.flights = [{ id: 'final' }];
  room.ops = { table: () => ({ handNo: 29 }) };
  assert.equal(clock().levelEndsAt, null);
  assert.equal(clock().handsToNextLevel, 1);
});

test('a future synchronized event never advertises a break before it starts', () => {
  const before = (minute, now) => tournamentLobby({
    t: { ...base, start_at: new Date(START + minute * 60000).toISOString(),
      payout_curve: 'gg', break_every_min: 60, break_len_min: 5, break_sync_min: 55 },
    room: null, now: START + now * 60000,
  });
  for (const now of [10, 56]) {
    const later = before(80, now);
    assert.equal(later.breaks.onBreak, false);
    assert.equal(later.breaks.nextBreakAt, START + 115 * 60000);
    assert.equal(later.nextBreak.startAt, later.breaks.nextBreakAt);
  }
  const inside = before(57, 10);
  assert.equal(inside.breaks.onBreak, false);
  assert.equal(inside.breaks.nextBreakAt, START + 57 * 60000);
  assert.equal(inside.nextBreak.endAt, START + 60 * 60000);
});

test('GG defaults missing break settings to the synchronized hourly break', () => {
  const t = { ...base, start_at: '2026-11-14T18:42:00Z', payout_curve: 'gg', break_every_min: null, break_len_min: null };
  const lobby = tournamentLobby({ t, room: null, now: Date.parse('2026-11-14T18:56:00Z') });
  assert.equal(lobby.breaks.onBreak, true);
  assert.equal(tournamentLobby({ t, now: START }).breaks.nextBreakAt, START + 55 * 60000);
  assert.equal(tournamentLobby({ t: { ...t, break_every_min: 0 }, now: START }).breaks.nextBreakAt, null);
});

test('late registration level excludes a synchronized break inside the window', () => {
  const t = { ...base, start_at: '2027-01-03T04:50:00Z', blind_speed: 8, late_reg: 48,
    payout_curve: 'gg', break_every_min: 60, break_len_min: 5, break_sync_min: 55 };
  assert.equal(lateRegistration(t, Date.parse('2027-01-03T05:30:00Z')).closesAtLevel, 6);
  assert.equal(lateRegistration({ ...t, late_reg: 13 }).closesAtLevel, 1);
  assert.equal(lateRegistration({ ...t, late_reg: 14 }).closesAtLevel, 2);
  assert.equal(lateRegistration({ ...t, late_reg: 74 }).closesAtLevel, 8);
});
