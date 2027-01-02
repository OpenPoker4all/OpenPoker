// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, statSync } from 'node:fs';
import { roster } from './engine.js';

const positive = (n) => Number.isSafeInteger(n) && n > 0;
const validRow = (row) =>
  positive(row.n) &&
  Number.isFinite(row.mean) &&
  Array.isArray(row.w) &&
  row.w.length === 4 &&
  row.w.every(Number.isFinite);

// Only completed comparison rounds belong on the leaderboard. A trainer save can
// occur halfway through measuring the field.
export function project({ saved, bots }) {
  const expected = roster();
  if (!positive(saved) || bots.length !== 100) throw Error('Invalid training checkpoint');
  const events = bots[0].events;
  if (!positive(events)) throw Error('Missing tournament count');
  const common = Math.min(...bots.map((b) => b.history.at(-1).events));
  return {
    saved,
    bots: bots.map(({ id, name, events: count, memory, history }, i) => {
      const rows = Object.values(memory);
      if (id !== i || name !== expected[i].name || count !== events || !rows.length || !rows.every(validRow))
        throw Error('Invalid trained bot');
      let previous = 0;
      const points = history
        .filter((h) => h.events <= common)
        .map(({ events, n, baseline, delta, margin, time }) => {
          if (
            !positive(events) ||
            events <= previous ||
            !positive(time) ||
            time > saved ||
            n !== 128 ||
            ![baseline, delta, margin].every(Number.isFinite) ||
            baseline < 1 ||
            baseline > 100 ||
            baseline - delta < 1 ||
            baseline - delta > 100 ||
            margin < 0
          )
            throw Error('Invalid benchmark');
          previous = events;
          return { events, n, baseline, delta, margin, time };
        });
      if (previous !== common || common > count || !points.length || points.length > 169)
        throw Error('Incomplete benchmark');
      return { id, name, memory, events, history: points };
    }),
  };
}

let cache;
export function checkpoint(path) {
  const { mtimeMs, size, ino } = statSync(path);
  if (size > 16000000) throw Error('Oversized Academy checkpoint');
  if (cache && cache.path === path && cache.mtimeMs === mtimeMs && cache.ino === ino) return cache;
  const raw = JSON.parse(readFileSync(path, 'utf8'));
  const expected = roster();
  if (
    raw.bots.length !== 100 ||
    raw.bots.some((b, i) => b.id !== i || b.name !== expected[i].name || !b.memory)
  )
    throw Error('Invalid Academy roster');
  // Operator mounts may predate benchmarks or still be measuring the first round.
  let data = { bots: raw.bots };
  if (raw.saved) {
    try {
      data = project(raw);
    } catch {
      // Keep practice available without publishing incomplete measurements.
    }
  }
  cache = { path, mtimeMs, ino, bots: data.bots, saved: data.saved };
  return cache;
}
export function progress(id, path = process.env.DANGG_ACADEMY_FILE) {
  if (!path) return null;
  const { saved, bots } = checkpoint(path);
  if (!saved) return null;
  const field = roster();
  return {
    saved,
    events: bots[0].events,
    bots: bots.map(({ name, id, history }) => ({ id, name, style: field[id].style, latest: history.at(-1) })),
    history: Number.isInteger(id) ? bots[id]?.history : undefined,
  };
}
