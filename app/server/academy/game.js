// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync, statSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { setImmediate as pause } from 'node:timers/promises';
import { roster, round, run, random } from './engine.js';
import { report, handText, explain } from './report.js';

// Version 1 uses the same reproducible training field after a restart. No human hands enter training.
let profiles;
async function train() {
  const bots = roster(),
    rng = random(318117);
  for (let i = 0; i < 100; i++) {
    round(bots, rng);
    await pause();
  }
  return bots;
}
export function newGame() {
  const pool = Array.from({ length: 100 }, (_, i) => i);
  return {
    seed: randomInt(2 ** 32),
    seats: Array.from({ length: 8 }, () => pool.splice(randomInt(pool.length), 1)[0]),
    moves: [],
  };
}
// Read a trusted, operator-mounted Academy checkpoint. Pin only the eight selected
// policies so an update on the trainer cannot rewrite an in-progress game.
let cache;
export function snapshot(game, path = process.env.DANGG_ACADEMY_FILE) {
  if (!path) return null;
  const { mtimeMs, size } = statSync(path);
  if (size > 16000000) throw Error('Oversized Academy checkpoint');
  if (!cache || cache.path !== path || cache.mtimeMs !== mtimeMs) {
    const { bots } = JSON.parse(readFileSync(path, 'utf8'));
    const expected = roster();
    if (bots.length !== 100 || bots.some((b, i) => b.id !== i || b.name !== expected[i].name || !b.memory))
      throw Error('Invalid Academy roster');
    cache = { path, mtimeMs, bots };
  }
  return JSON.stringify(game.seats.map((i) => cache.bots[i].memory));
}
export async function play(game, move, pinned = null) {
  const bots = pinned ? roster() : await (profiles ??= train());
  const memory = pinned ? JSON.parse(pinned) : null;
  const field = [
    { human: true, name: 'You' },
    ...game.seats.map((i, j) => (memory ? { ...bots[i], memory: memory[j] } : bots[i])),
  ];
  const reviews = [],
    runner = run(field, game.seed, false, null, reviews);
  let step = runner.next();
  for (const prior of game.moves) step = runner.next(prior);
  if (move) {
    const { action, to } = move,
      v = step.value;
    if (
      step.done ||
      !(
        (action === 0 && v.price > 0) ||
        action === 1 ||
        (action === 2 && v.can && Number.isInteger(to) && to >= v.minimum && to <= v.max)
      )
    )
      return null;
    const choice = { action, to };
    game.moves.push(choice);
    step = runner.next(choice);
  }
  if (!step.done) return { turn: game.moves.length, ...step.value };
  const standings = field
    .map((b, i) => ({ name: b.name, place: step.value[i] }))
    .sort((a, b) => a.place - b.place);
  return {
    done: true,
    standings,
    full: report({ reviews, standings }),
    hands: reviews.map((h) => ({
      number: h.number,
      summary: handText({ ...h, actions: [] }),
      decisions: h.actions.map((a) => ({ name: a.name, text: explain(a) })),
    })),
  };
}
