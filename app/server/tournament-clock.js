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

export function levelDeadline(d, start, duration) {
  const p = periods(d);
  if (!p) return start + duration;
  const target = playing(d, start) + duration;
  return d.breakAnchor + target + Math.max(0, Math.ceil(target / p.play) - 1) * (p.cycle - p.play);
}

export function levelsElapsed(d, start, end, interval) {
  return Math.max(0, Math.floor((playing(d, end) - playing(d, start)) / interval));
}

export function syncBlindClock(d, now) {
  const interval = Number(d.blindEvery) * 60000;
  const start = Number(d.levelStartedAt);
  const levels = interval > 0 && start ? levelsElapsed(d, start, now, interval) : 0;
  if (levels > 0) {
    d.level = clampTournamentLevel((Number(d.level) || 1) + levels);
    d.levelStartedAt = levelDeadline(d, start, levels * interval);
  }
  return d.level || 1;
}
