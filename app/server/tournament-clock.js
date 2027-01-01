import { clampTournamentLevel } from './tournament-blinds.js';

// All flights use the event's scheduled start as their common anchor. The final
// minutes of each cycle are a break (55 minutes of play + 5 off by default).
export function breakSchedule(t) {
  return {
    breakAnchor: Date.parse(t.start_at),
    break_every_min: t.break_every_min ?? (String(t.id).startsWith('showcase-') ? 0 : 60),
    break_len_min: t.break_len_min ?? 5,
  };
}

function periods(d) {
  // GG-curve events break on the synchronized schedule held by their room (nextBreakWindow).
  // Running this start-relative schedule as well gave them a second, unadvertised break.
  if (d.payoutCurve === 'gg') return null;
  const cycle = d.break_every_min * 60000;
  const rest = d.break_len_min * 60000;
  return Number.isFinite(d.breakAnchor) && rest > 0 && cycle > rest ? { cycle, play: cycle - rest } : null;
}

export function breakState(d, now) {
  const p = periods(d);
  if (!p) return { onBreak: false, nextBreakAt: null, breakEndsAt: null };
  const elapsed = Math.max(0, now - d.breakAnchor);
  const cycleStart = d.breakAnchor + Math.floor(elapsed / p.cycle) * p.cycle;
  const onBreak = now >= cycleStart + p.play;
  return { onBreak, nextBreakAt: cycleStart + p.play + (onBreak ? p.cycle : 0),
    breakEndsAt: onBreak ? cycleStart + p.cycle : null };
}

// Map wall time to elapsed playing time, removing complete and partial breaks.
function playing(d, time) {
  const p = periods(d);
  const elapsed = time - (d.breakAnchor || 0);
  if (!p || elapsed <= 0) return elapsed;
  return Math.floor(elapsed / p.cycle) * p.play + Math.min(elapsed % p.cycle, p.play);
}

// Map elapsed playing time back to the wall time it is reached, after breaks.
function wallAt(d, play) {
  const p = periods(d);
  if (!p || play <= 0) return (d.breakAnchor || 0) + play;
  return d.breakAnchor + play + Math.max(0, Math.ceil(play / p.play) - 1) * (p.cycle - p.play);
}

export function levelDeadline(d, start, duration) {
  return periods(d) ? wallAt(d, playing(d, start) + duration) : start + duration;
}

// After a restart, start the level so the playing time it had at savedAt is kept.
// Without breaks this is the plain downtime shift; with breaks the shift is in
// playing time, so a break during the downtime is not counted twice.
export function resumeLevelStart(d, startedAt, savedAt, now) {
  if (!savedAt) return startedAt;
  if (!periods(d)) return startedAt + Math.max(0, now - savedAt);
  const played = Math.max(0, playing(d, Math.min(savedAt, now)) - playing(d, startedAt));
  return wallAt(d, playing(d, now) - played);
}

export function levelsElapsed(d, start, end, interval) {
  return Math.max(0, Math.floor((playing(d, end) - playing(d, start)) / interval));
}

// Match the hand baseline used by PokerTable.tick, including final-table rollback.
export function levelTiming(d, handNo) {
  const size = Number(d.levelEveryHands);
  const timing = d.adminPaused ? { pausedAt: d.adminPausedAt } : {};
  if (size > 0) {
    const played = Math.max(0, handNo - (Number(d.levelHandBase) || 0));
    timing.handsToNextLevel = size - played % size;
  }
  return timing;
}

export function syncBlindClock(d, now) {
  if (d.adminPaused) return Number(d.level) || 1;
  if (Number(d.levelEveryHands) > 0) return d.level || 1;
  const interval = Number(d.blindEvery) * 60000;
  const start = Number(d.levelStartedAt);
  const levels = interval > 0 && start ? levelsElapsed(d, start, now, interval) : 0;
  if (levels > 0) {
    d.level = clampTournamentLevel((Number(d.level) || 1) + levels, d);
    d.levelStartedAt = levelDeadline(d, start, levels * interval);
  }
  return d.level || 1;
}
