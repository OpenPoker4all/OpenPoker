// Original looping themes and win flourishes, one per casino world. A step sequencer places the
// notes and wraps their tails back to the start, so every loop joins without a seam.
import { mix, at, SR } from './sound-dsp.mjs';
import {
  bass, bell, brass, chord, clank, coins, drum, flute, hat, kick, marimba, pad, pluck, rhodes, run, saw, shaker, snare,
} from './casino-instruments.mjs';

/** parts: [{ every step index -> layers }]; `steps` sixteenth-note slots per bar. */
function sequence({ bpm, bars, steps = 16, beats = 4, parts }) {
  const step = (60 / bpm) * (beats / steps);
  const seconds = step * steps * bars;
  const layers = parts.flatMap((part) => Array.from({ length: bars * steps }, (_, i) => {
    const data = part(i % steps, Math.floor(i / steps), i);
    return data ? [].concat(data).map((d) => at(i * step, d)) : [];
  }).flat());
  const long = mix(seconds + 4, layers);
  const n = Math.round(seconds * SR);
  return { seconds: n / SR, data: long.slice(0, n).map((x, i) => x + (long[n + i] || 0)) };
}

const pick = (list, i) => list[i % list.length];
const on = (steps, s, make) => (steps.includes(s) ? make() : null);

export const THEMES = {
  olympus: () => {
    const chords = [[50, 57, 62, 65], [48, 55, 60, 64], [53, 60, 65, 69], [55, 62, 67, 71]];
    return sequence({ bpm: 84, bars: 8, parts: [
      (s, b) => on([0], s, () => pick(chords, b).slice(0, 3).map((n) => pad(n, 3, 0.11))),
      (s, b) => on([0, 2, 4, 6, 8, 10, 12, 14], s, () => pluck(pick([...pick(chords, b), ...pick(chords, b).map((n) => n + 12)], s / 2 + (b % 2) * 3), 1.1, 0.26)),
      (s, b) => on(b % 2 ? [0, 10, 12] : [0, 8], s, () => drum(62, 0.5, 0.8)),
      (s, b) => (b % 4 === 3 ? on([8, 10, 12, 14], s, () => bell([81, 84, 86, 89][(s - 8) / 2], 1.3, 0.12)) : null),
    ] });
  },
  disco: () => {
    const roots = [45, 41, 48, 43];
    const stabs = [[69, 72, 76], [69, 72, 77], [67, 72, 76], [67, 71, 74]];
    return sequence({ bpm: 118, bars: 8, parts: [
      (s) => on([0, 4, 8, 12], s, () => kick(0.6)),
      (s) => on([2, 6, 10, 14], s, () => hat(0.22, 0.09)),
      (s) => on([4, 12], s, () => snare(0.22)),
      (s, b) => (s % 2 === 0 ? bass(pick(roots, b) + (s % 4 === 2 ? 12 : 0), 0.2, 0.42) : null),
      (s, b) => on([3, 6, 11], s, () => pick(stabs, b).map((n) => saw(n, 0.14, 0.09))),
      (s, b) => (b % 4 > 1 ? on([0, 3, 6, 8, 10, 14], s, () => bell(pick([81, 84, 88, 86, 84, 79], s), 0.4, 0.1)) : null),
    ] });
  },
  robo: () => {
    const roots = [40, 40, 43, 38];
    return sequence({ bpm: 124, bars: 8, parts: [
      (s) => on([0, 7, 8, 14], s, () => kick(0.6)),
      (s) => on([4, 12], s, () => clank(0.24, 520)),
      (s, b) => (s % 2 === 1 ? hat(0.1 + (s % 4 === 3 ? 0.06 : 0), 0.03, b + s) : null),
      (s, b) => bass(pick(roots, b) + [0, 0, 12, 0, 7, 0, 12, 10][s % 8], 0.12, 0.3),
      (s, b) => on([0, 3, 6, 9, 12, 14], s, () => saw(pick([64, 67, 71, 74, 76, 71], s + b), 0.12, 0.09)),
      (s, b) => (b % 4 === 3 ? on([10, 11, 13, 15], s, () => clank(0.14, 1100 + s * 60)) : null),
    ] });
  },
  clover: () => {
    const tune = [[67, 71, 74, 79, 78, 74], [76, 74, 71, 74, 71, 67], [69, 72, 76, 81, 79, 76], [78, 74, 71, 69, 66, 62]];
    const roots = [43, 48, 45, 50];
    return sequence({ bpm: 108, bars: 8, steps: 12, beats: 4, parts: [
      (s, b) => (s % 2 === 0 ? (b % 4 < 2 ? flute : pluck)(pick(tune, b)[s / 2] + (b > 3 ? 12 : 0), 0.4, 0.22) : null),
      (s, b) => on([0, 6], s, () => bass(pick(roots, b), 0.4, 0.34)),
      (s) => on([0, 3, 6, 9], s, () => drum(s % 6 ? 128 : 92, 0.32, 0.25)),
      (s, b) => on([3, 9], s, () => [0, 4, 7].map((d) => pluck(pick(roots, b) + 12 + d, 0.35, 0.1))),
      (s) => (s % 3 === 2 ? shaker(0.08) : null),
    ] });
  },
  samurai: () => {
    const scale = [62, 63, 67, 69, 72, 74, 75, 79];
    const phrase = [0, 4, 3, 2, 5, 4, 7, 6, 5, 2, 3, 1];
    return sequence({ bpm: 78, bars: 8, parts: [
      (s, b) => on(b % 2 ? [0, 3, 6, 12] : [0, 4, 10], s, () => pluck(scale[phrase[(b * 4 + s) % phrase.length]], 1.4, 0.34)),
      (s, b) => on(b % 4 === 3 ? [0, 8, 10, 12, 13, 14, 15] : [0, 10], s, () => drum(b % 4 === 3 && s > 8 ? 92 : 58, 0.55, 0.8)),
      (s, b) => (b % 4 === 1 ? on([0, 8], s, () => flute(s ? 74 : 75, 1.5, 0.14)) : null),
      (s, b) => (b % 2 === 0 && s === 0 ? [38, 45].map((n) => pad(n, 5, 0.1)) : null),
    ] });
  },
  jungle: () => {
    const lines = [[57, 64, 69, 72, 69, 64, 67, 69], [55, 62, 67, 71, 67, 62, 64, 67]];
    return sequence({ bpm: 102, bars: 8, parts: [
      (s, b) => (s % 2 === 0 ? marimba(pick(lines, Math.floor(b / 2))[s / 2] + (b % 4 === 3 ? 12 : 0), 0.4, 0.3) : null),
      (s) => on([0, 6, 10], s, () => drum(74, 0.5, 0.4)),
      (s) => on([3, 7, 11, 14], s, () => drum(s % 2 ? 176 : 150, 0.3, 0.2)),
      (s, b) => shaker(s % 4 === 0 ? 0.1 : 0.05, b * 16 + s),
      (s, b) => (b % 4 === 1 ? on([0, 3, 8], s, () => flute([81, 84, 79][s % 5 % 3], 0.45, 0.1)) : null),
    ] });
  },
  salon: () => {
    const chords = [[50, 60, 65, 69], [43, 59, 65, 69], [48, 59, 64, 67], [45, 61, 64, 67]];
    const walk = [[38, 41, 45, 44], [43, 47, 50, 49], [48, 52, 55, 52], [45, 49, 52, 40]];
    return sequence({ bpm: 88, bars: 8, steps: 12, parts: [
      (s, b) => on([0, 5], s, () => pick(chords, b).slice(1).map((n) => rhodes(n, s ? 0.9 : 1.5, 0.15))),
      (s, b) => (s % 3 === 0 ? bass(pick(walk, b)[s / 3], 0.5, 0.36) : null),
      (s) => on([0, 3, 5, 6, 9, 11], s, () => hat(0.06, 0.14)),
      (s, b) => (b % 4 === 3 ? on([2, 3, 5, 8], s, () => rhodes([76, 74, 72, 69][[2, 3, 5, 8].indexOf(s)], 0.8, 0.14)) : null),
    ] });
  },
  orbit: () => {
    const chords = [[45, 60, 64, 69], [41, 60, 65, 69], [48, 60, 64, 67], [43, 59, 62, 67]];
    return sequence({ bpm: 104, bars: 8, parts: [
      (s, b) => (s % 2 === 0 ? bell(pick([...pick(chords, b).slice(1), pick(chords, b)[1] + 12], s / 2) + 12, 0.7, 0.12) : null),
      (s, b) => on([0, 6, 8, 14], s, () => bass(pick(chords, b)[0], 0.3, 0.36)),
      (s) => on([0, 8], s, () => kick(0.45)),
      (s) => on([4, 12], s, () => hat(0.12, 0.12)),
      (s, b) => (s === 0 ? pick(chords, b).slice(1).map((n) => pad(n, 3, 0.08)) : null),
    ] });
  },
};

const taiko = [0, 0.18, 0.36, 0.45, 0.54].map((t) => at(t, drum(60, 0.8, 0.8)));
const big = (seconds, layers) => mix(seconds, [...layers, ...coins(7, 36, 0.9, seconds - 0.4, 0.18)]);

/** Each slot world's own win and big-win flourish. */
export const FLOURISHES = {
  'win-olympus': () => mix(1.7, [...run(pluck, [62, 65, 69, 74, 77, 81], 0, 0.07, 1, 0.32), ...chord(bell, [86, 89], 0.42, 1.1, 0.2), at(0, drum(62, 0.6))]),
  'big-olympus': () => big(4, [at(0, drum(48, 1, 1.2)), at(0.4, drum(48, 1, 1.2)), ...chord(brass, [50, 57, 62, 65], 0, 0.36, 0.24), ...chord(brass, [55, 62, 67, 71, 74], 0.4, 2.2, 0.22), ...run(pluck, [74, 77, 81, 86, 89, 93, 98], 0.5, 0.08, 1.2, 0.26)]),
  'win-disco': () => mix(1.4, [...run(saw, [69, 72, 76, 81], 0, 0.09, 0.16, 0.2), ...chord(saw, [69, 72, 76, 81], 0.4, 0.4, 0.12), at(0, kick()), at(0.4, kick()), ...run(bell, [93, 96, 100], 0.42, 0.06, 0.7, 0.18)]),
  'big-disco': () => big(3.8, [...[0, 0.25, 0.5, 0.75, 1, 1.25].map((t) => at(t, kick(0.8))), ...[0.125, 0.375, 0.625, 0.875].map((t) => at(t, hat(0.3, 0.1))), ...chord(saw, [65, 69, 72, 77], 0, 0.4, 0.13), ...chord(saw, [67, 71, 74, 79], 0.5, 0.4, 0.13), ...chord(saw, [69, 73, 76, 81], 1, 1.6, 0.13), ...run(bell, [81, 85, 88, 93, 97, 100], 1, 0.09, 1, 0.22)]),
  'win-robo': () => mix(1.3, [...run(saw, [64, 71, 76, 83], 0, 0.07, 0.12, 0.24), at(0.3, clank(0.5, 900)), at(0.38, clank(0.4, 1350)), ...chord(bell, [88, 95], 0.3, 0.9, 0.24)]),
  'big-robo': () => big(3.7, [...run(saw, [52, 55, 59, 64, 67, 71, 76, 79, 83, 88], 0, 0.06, 0.14, 0.24), ...chord(saw, [64, 68, 71, 76], 0.66, 1.4, 0.15), at(0.66, kick(1)), ...[0.7, 0.84, 0.98, 1.12].map((t, k) => at(t, clank(0.35, 700 + k * 220))), ...run(bell, [88, 92, 95, 100], 0.8, 0.1, 1.2, 0.24)]),
  'win-clover': () => mix(1.6, [...run(flute, [74, 79, 83, 86, 83, 86], 0, 0.1, 0.3, 0.3), ...coins(4, 10, 0.5, 1.3, 0.24), at(0, drum(120, 0.4, 0.3)), at(0.3, drum(120, 0.4, 0.3))]),
  'big-clover': () => big(4, [...run(flute, [67, 71, 74, 79, 78, 79, 83, 86, 91], 0, 0.12, 0.36, 0.3), ...chord(pluck, [55, 62, 67, 71], 0, 1, 0.2), ...chord(brass, [55, 62, 67, 71], 1.1, 1.8, 0.16), ...[0, 0.24, 0.48, 0.72, 1.1].map((t) => at(t, drum(96, 0.6, 0.4)))]),
  'win-samurai': () => mix(1.7, [...run(pluck, [62, 67, 69, 74, 75, 79], 0, 0.08, 1.2, 0.36), at(0, drum(58, 0.8)), at(0.4, drum(92, 0.6)), ...chord(bell, [86, 91], 0.45, 1, 0.16)]),
  'big-samurai': () => big(4, [...taiko, at(0.8, drum(46, 1, 1.4)), ...run(pluck, [50, 57, 62, 67, 69, 74, 79, 81], 0.1, 0.09, 1.4, 0.34), ...chord(brass, [50, 57, 62, 67], 0.8, 1.9, 0.18), at(0.85, flute(86, 1.4, 0.24))]),
  'win-jungle': () => mix(1.5, [...run(marimba, [69, 72, 76, 81, 84, 88], 0, 0.075, 0.5, 0.45), at(0, drum(74, 0.7, 0.5)), at(0.22, drum(150, 0.5, 0.3)), ...chord(bell, [93, 96], 0.45, 0.9, 0.14)]),
  'big-jungle': () => big(3.9, [...[0, 0.15, 0.3, 0.38, 0.45, 0.6, 0.75, 0.9].map((t, k) => at(t, drum(k % 2 ? 150 : 74, 0.8, 0.5))), ...run(marimba, [57, 60, 64, 69, 72, 76, 81, 84, 88, 93], 0, 0.09, 0.6, 0.4), ...chord(brass, [57, 64, 69, 73], 0.95, 1.8, 0.18)]),
};
