// The tournament lobby's live view (reference section 16): blind structure, blind
// clock, ranked players, stack stats and tables. Pure functions over the tournament
// row and its TournamentRoom so the lobby shows exactly what the tables play.
import {flipGoLevels} from './flip-go-blinds.js';
import { MAX_TOURNAMENT_LEVEL, tournamentLevelBlinds } from './tournament-blinds.js';
import { ggBlindLevels, minimumField, mysteryPoolSummary, nextBreakWindow } from './gg-tournament-rules.js';
import { mttDealSnapshot } from './mtt-deal.js';

import { breakSchedule, breakState, levelDeadline, levelTiming, levelsElapsed } from './tournament-clock.js';

const MINUTE = 60_000;
export function levelMinutes(t) {
  return Math.max(1, Number(t.blind_speed) || 10);
}

export function baseBlinds(t) {
  const minutes = levelMinutes(t);
  const structure = minutes <= 3 ? 'Hyper' : minutes <= 6 ? 'Turbo' : 'Regular';
  const depth = structure === 'Hyper' || String(t.id).startsWith('showcase-') ? 50 : structure === 'Turbo' ? 75 : 100;
  const sb = Math.max(1, Math.round(Number(t.starting_stack || 10000) / (2 * depth)));
  const anteMode = !t.chip_economy && t.ruleset === 'play_flip_go' ? 'per-player' : 'big-blind';
  return { baseSb: sb, baseBb: sb * 2, anteMode, structure };
}

export function blindStructure(t) {
  if(t.ruleset==='play_flip_go' && !t.chip_economy)return flipGoLevels.map((row,i)=>({level:i+1,...row,minutes:5}));
  if (t.structure_type) {
    const levels = ggBlindLevels(t.structure_type, {
      startingStack: Number(t.starting_stack) || 10_000,
      levelMinutes: Number(t.blind_speed) || undefined,
    });
    if (levels?.length) return levels;
  }
  const base = baseBlinds(t);
  const minutes = levelMinutes(t);
  return Array.from({ length: MAX_TOURNAMENT_LEVEL }, (_, i) => ({ level: i + 1, ...tournamentLevelBlinds(base, i + 1), minutes }));
}

// Match the descriptor used by the room, including defaults for older catalog entries.
function ggSchedule(t) {
  return { ...breakSchedule(t), start_at: t.start_at, break_sync_min: t.break_sync_min };
}

function closingLevel(t, start, end, interval) {
  if (t.payout_curve !== 'gg') return 1 + levelsElapsed(breakSchedule(t), start, end, interval);
  const schedule = ggSchedule(t);
  let played = end - start;
  for (let cursor = start; cursor < end;) {
    const window = nextBreakWindow(schedule, cursor);
    if (!window || window.startAt >= end || window.endAt <= cursor) break;
    played -= Math.min(end, window.endAt) - Math.max(cursor, window.startAt);
    cursor = window.endAt;
  }
  // The deadline is exclusive. A new level starting at the cutoff never accepts an entry.
  return Math.max(1, Math.ceil(played / interval));
}

/** When late registration closes, and the blind level running at that moment. */
export function lateRegistration(t, now = Date.now(), full = Boolean(t.max_players && t.entrants >= t.max_players)) {
  const startAt = Date.parse(t.start_at);
  const lateMinutes = Math.max(0, Number(t.late_reg) || 0);
  const endsAt = t.registration_closed_at || (Number.isFinite(startAt) ? startAt + lateMinutes * MINUTE : null);
  const levels = blindStructure(t);
  const levelMin = levels[0]?.minutes || levelMinutes(t);
  return {
    minutes: lateMinutes,
    endsAt,
    closesAtLevel: endsAt == null ? null : Math.min(t.ruleset === 'play_flip_go' && !t.chip_economy ? flipGoLevels.length : (levels.length || MAX_TOURNAMENT_LEVEL), closingLevel(t, startAt, endsAt, levelMin * MINUTE)),
    full,
    open: t.phase_type !== 'final' && !t.itm_closed && !full && endsAt != null && now < endsAt && ['registering', 'running'].includes(t.status),
  };
}

const cleanCountry = (c) => (/^[A-Za-z]{2}$/.test(String(c || '')) ? String(c).toUpperCase() : '');

function blindClock(room, t) {
  const d = room.tournament || {};
  const ggLevels = d.ggStructure ? ggBlindLevels(d.ggStructure, { startingStack: d.startingStack || t.starting_stack, levelMinutes: d.blindEvery || t.blind_speed }) : null;
  const maxLevel = d.flipGoLevels ? flipGoLevels.length : (ggLevels?.length || MAX_TOURNAMENT_LEVEL);
  const level = Math.max(1, Math.min(maxLevel, Number(d.level) || 1));
  const base = d.flipGoLevels || d.ggStructure || d.baseBb ? d : baseBlinds(t);
  const minutes = d.ggStructure ? Math.max(1, Number(d.blindEvery) || ggLevels?.[0]?.minutes || levelMinutes(t)) : Math.max(1, Number(d.blindEvery) || levelMinutes(t));
  const startedAt = Number(d.levelStartedAt) || null;
  const handNo = d.levelEveryHands && room.flights?.length === 1 ? room.ops.table(room.flights[0].id)?.handNo : 0;
  const timing = levelTiming(d, handNo ?? 0);
  return {
    level,
    ...tournamentLevelBlinds(base, level),
    next: level < maxLevel ? { level: level + 1, ...tournamentLevelBlinds(base, level + 1) } : null,
    ...timing,
    levelEndsAt: startedAt && !timing.handsToNextLevel ? levelDeadline(d, startedAt, minutes * MINUTE) : null,
    minutes,
  };
}

/** The blinds a room was playing, for the record of a finished event. */
export function roomBlinds(room, t) {
  const { level, sb, bb, ante, anteMode } = blindClock(room, t);
  return { level, sb, bb, ante, ...(anteMode ? { anteMode } : {}) };
}

function stackStats(stacks, starting) {
  if (!stacks.length) return null;
  const total = stacks.reduce((a, b) => a + b, 0);
  return { starting, largest: Math.max(...stacks), average: Math.round(total / stacks.length), smallest: Math.min(...stacks) };
}

/** PKO: the largest bounty on a remaining player, and all bounty still on their heads. */
function bountyStats(alive) {
  const heads = alive.map((p) => Math.max(0, Math.floor(Number(p.bounty) || 0)));
  return { highest: heads.length ? Math.max(...heads) : 0, inPlay: heads.reduce((a, b) => a + b, 0) };
}

function livePlayers(room, countryOf) {
  return room.alivePlayers()
    .map((p) => ({ id: p.id, nick: p.nick, stack: Number(p.stack) || 0, table: p.index, ...(room.tournament?.progressiveBounty ? {bounty:room.tableOf(p.id)?.seatOf(p.id)?.player?.bounty} : {}), isBot: !!p.isBot, country: p.isBot ? '' : cleanCountry(countryOf(p.id)) }))
    .sort((a, b) => b.stack - a.stack || String(a.nick).localeCompare(String(b.nick)))
    .map((p, i) => ({ rank: i + 1, ...p }));
}

function liveTables(room) {
  return room.flightState().map((f) => {
    const stacks = f.players.map((p) => Number(p.stack) || 0);
    return {
      index: f.index, id: f.id, players: f.players.length, seats: room.finalTable ? room.finalSeats() : room.seats,
      largest: stacks.length ? Math.max(...stacks) : 0, smallest: stacks.length ? Math.min(...stacks) : 0,
    };
  });
}

/**
 * @param {{ t: object, room: object|null, full?: boolean, registrants: {id:number,nick:string,country?:string}[], now?: number, countryOf?: (id:number)=>string }} input
 */
export function tournamentLobby({ t, room, full, registrants = [], now = Date.now(), countryOf = () => '' }) {
  const starting = Number(t.starting_stack) || 0;
  const structure = blindStructure(t);
  const lateReg = lateRegistration(t, now, full);
  // A deal fixes the pool just like the authoritative register endpoint does.
  // Keep the lobby action in lockstep so a stale countdown cannot advertise entry.
  if (room?.deal || room?.dealLocksPool?.() || room?.goPlaces) lateReg.open = false;
  const start = Date.parse(t.start_at);
  const upcoming = t.payout_curve === 'gg' && start > now;
  const window = t.payout_curve === 'gg' ? nextBreakWindow(ggSchedule(t), upcoming ? start : now) : null;
  // A tournament starting inside a synchronized break observes only its remaining time.
  const nextBreak = upcoming && window?.active
    ? { ...window, active: false, startAt: start, durationMs: window.endAt - start } : window;
  const breaks = t.payout_curve === 'gg' && nextBreak
    ? { onBreak: nextBreak.active, nextBreakAt: nextBreak.active ? null : nextBreak.startAt,
        breakEndsAt: nextBreak.active ? nextBreak.endAt : null }
    : breakState(breakSchedule(t), Math.max(now, start));
  const extra = { minPlayers: minimumField(t) };
  if (nextBreak) extra.nextBreak = nextBreak;
  if (room?.tournament?.mysteryPool) extra.mysteryPool = mysteryPoolSummary(room.tournament.mysteryPool);
  if (room?.handForHand) extra.handForHand = true;
  if (room?.mttDeal?.allowed) extra.deal = mttDealSnapshot(room.mttDeal, room.alivePlayers?.() || []);
  if (room?.tournament?.shootoutRound) extra.shootoutRound = room.tournament.shootoutRound;
  if (room?.tournament?.fft) extra.fft = room.tournament.fft;
  if (room && t.status === 'running') {
    const alive = livePlayers(room, countryOf);
    // Players already out stay listed under the live field, with the place they took and its prize.
    const playing = new Set(alive.map((p) => p.id));
    const finished = (room.finished || []).filter((p) => !playing.has(p.id))
      .map((p) => ({ id: p.id, nick: p.nick, rank: p.place, stack: 0, table: null,
        finished: true, payout: p.payout, isBot: !(Number(p.id) > 0), country: cleanCountry(countryOf(p.id)) }))
      .sort((a, b) => a.rank - b.rank);
    if (room.tournament?.progressiveBounty) extra.bounties = bountyStats(alive);
    return { structure, breaks, lateReg, clock: blindClock(room, t), players:[...alive,...finished], stacks: stackStats(alive.map((p) => p.stack), starting), tables: liveTables(room), ...extra };
  }
  if (t.status === 'registering') {
    const players = registrants.map((r, i) => ({ rank: i + 1, id: r.id, nick: r.nick, stack: r.stack ?? starting, table: null, isBot: !!r.isBot, country: cleanCountry(r.country) }));
    return { structure, breaks, lateReg, clock: null, players, stacks: stackStats(t.phase_type === 'final' ? players.map(p => p.stack) : [starting], starting), tables: [], ...extra };
  }
  return { structure, breaks, lateReg, clock: null, players: [], stacks: null, tables: [], ...extra };
}

const FORMAT_GAME = { NLH: 'holdem', PLO: 'omaha', 'PLO-5': 'omaha5', 'PLO-6': 'omaha6', 'Short Deck': 'shortdeck' };
const TOURNAMENT_GAMES = new Set(Object.values(FORMAT_GAME));

/** The game a tournament's flight tables deal: the advertised format wins over the legacy game column. */
export function tournamentGame(t = {}) {
  if (FORMAT_GAME[t.format]) return FORMAT_GAME[t.format];
  return TOURNAMENT_GAMES.has(t.game) ? t.game : 'holdem';
}
