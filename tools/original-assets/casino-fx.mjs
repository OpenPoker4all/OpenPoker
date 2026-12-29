// Casino effects: chips, cards, wheel, dice, reels, rocket and the shared win moments.
import { tone, noise, mix, at, rng, wobble, SR } from './sound-dsp.mjs';
import { chip } from './sound-table.mjs';
import { bell, brass, chord, coins, drum, kick, pluck, rhodes, run, snare } from './casino-instruments.mjs';

const thud = (amp = 0.4, f = 150) => tone({ f, f1: f * 0.7, dur: 0.09, amp, attack: 0.001, tau: 0.025 });
const click = (seed, amp = 0.5, hp = 2400) => noise({ dur: 0.02, amp, seed, hp, attack: 0.0003, tau: 0.004 });

/** Seamless loop: the tail is cross-faded into the head, so sample L continues at sample 0. */
export function loopable(data, seconds) {
  const n = Math.round(seconds * SR);
  const fade = data.length - n;
  return data.slice(0, n).map((x, i) => {
    if (i >= fade) return x;
    const w = i / fade;
    return x * Math.sqrt(w) + data[n + i] * Math.sqrt(1 - w);
  });
}

function impacts(seed, times, make) {
  const r = rng(seed);
  return times.map((t, k) => at(t, make(k, r), 1));
}

const die = (k, r, amp = 0.6) => mix(0.08, [
  at(0, tone({ f: 900 + r() * 700, dur: 0.06, amp, attack: 0.0005, tau: 0.01, partials: [[1, 1], [1.7, 0.6], [2.6, 0.3]] })),
  at(0, click(k * 7 + 3, amp * 0.6, 1500)),
]);

const shuffleTimes = (seed, count, span) => {
  const r = rng(seed);
  return Array.from({ length: count }, (_, k) => (span * (k + r() * 0.7)) / count);
};

const bounceTimes = (first, ratio, count) => Array.from({ length: count })
  .reduce(({ list, t, gap }) => ({ list: [...list, t], t: t + gap, gap: gap * ratio }), { list: [], t: 0, gap: first }).list;

export const CASINO_FX = {
  'chip-place': () => mix(0.14, [at(0, chip(3, 0.8)), at(0.028, chip(8, 0.5)), at(0, thud(0.3))]),
  'chip-stack': () => mix(0.42, [0, 0.05, 0.095, 0.135, 0.2].map((t, k) => at(t, chip(20 + k, 0.8 - k * 0.09)))),
  'card-slide': () => mix(0.26, [
    at(0, noise({ dur: 0.2, amp: 0.5, seed: 4, sweep: [1400, 5200, 0.9], attack: 0.03, release: 0.1 })), at(0.17, thud(0.35, 190)),
  ]),
  'card-flip': () => mix(0.2, [
    at(0, noise({ dur: 0.1, amp: 0.4, seed: 9, sweep: [2600, 7600, 1], attack: 0.01, release: 0.05 })),
    at(0.09, click(12, 0.8, 1800)), at(0.09, thud(0.4, 210)),
  ]),
  'ball-tick': () => mix(0.06, [at(0, click(31, 0.9, 1900)), at(0, tone({ f: 2300, dur: 0.05, amp: 0.4, attack: 0.0004, tau: 0.007, partials: [[1, 1], [1.6, 0.5]] }))]),
  'ball-drop': () => mix(1.1, impacts(5, bounceTimes(0.2, 0.78, 9), (k) => mix(0.07, [
    at(0, click(40 + k, 0.9 * 0.86 ** k, 1500)),
    at(0, tone({ f: 1500 + (k % 3) * 210, dur: 0.06, amp: 0.55 * 0.86 ** k, attack: 0.0004, tau: 0.01, partials: [[1, 1], [2.2, 0.5]] })),
  ]))),
  'dice-shake': () => mix(0.95, impacts(6, shuffleTimes(6, 26, 0.88), (k, r) => die(k, r, 0.3 + r() * 0.4))),
  'dice-roll': () => mix(0.95, impacts(8, bounceTimes(0.15, 0.86, 13), (k, r) => die(k, r, 0.9 * 0.87 ** k))),
  'reel-start': () => mix(0.34, [
    at(0, noise({ dur: 0.32, amp: 0.45, seed: 2, sweep: [350, 2600, 0.9], attack: 0.05, release: 0.18 })), at(0, thud(0.6, 120)), at(0.01, click(2, 0.5, 900)),
  ]),
  'reel-stop': () => mix(0.2, [
    at(0, thud(0.9, 135)), at(0, click(17, 0.6, 1200)),
    at(0.004, tone({ f: 660, dur: 0.18, amp: 0.3, attack: 0.001, tau: 0.045, partials: [[1, 1], [2, 0.5], [3, 0.2]] })),
  ]),
  riser: () => mix(1.7, [
    at(0, tone({ f: 220, f1: 990, dur: 1.65, amp: 0.3, attack: 0.3, release: 0.05, vib: 0.02, vibRate: 11, partials: [[1, 1], [1.5, 0.5], [2, 0.4]] })),
    at(0, noise({ dur: 1.65, amp: 0.25, seed: 14, sweep: [500, 5500, 1.4], attack: 1.2, release: 0.04 })),
    ...Array.from({ length: 15 }, (_, k) => at(1.6 * (1 - 0.86 ** k), thud(0.35 + k * 0.02, 100))),
  ]),
  'win-small': () => mix(0.8, [...run(bell, [76, 79, 84], 0, 0.075, 0.6, 0.42), at(0.15, bell(96, 0.5, 0.12))]),
  'win-medium': () => mix(1.6, [
    ...run(bell, [72, 76, 79, 84, 88, 91], 0, 0.085, 0.9, 0.36), ...chord(pluck, [60, 67, 72], 0, 0.8, 0.22),
    ...chord(bell, [84, 88, 91], 0.55, 1, 0.2), ...coins(9, 9, 0.5, 1.3, 0.16),
  ]),
  'win-big': () => mix(3.6, [
    ...[[0, [60, 64, 67], 0.2], [0.22, [60, 64, 67], 0.14], [0.38, [62, 67, 71], 0.32], [0.76, [64, 67, 72, 76], 1.7]]
      .flatMap(([t, notes, d]) => chord(brass, notes, t, d + 0.1, 0.24)),
    ...run(bell, [84, 88, 91, 96, 91, 96, 100, 103], 0.8, 0.1, 1, 0.2),
    at(0, kick()), at(0.38, kick()), at(0.76, drum(66, 1, 1)), at(0.7, snare(0.3)), ...coins(12, 34, 0.9, 3.2, 0.2),
  ]),
  'coin-shower': () => mix(2, coins(33, 42, 0, 1.75, 0.4, 1.25)),
  'cash-out': () => mix(1.1, [
    at(0, chip(4, 0.7)), ...run(bell, [83, 90, 95], 0.03, 0.07, 0.9, 0.4), ...coins(41, 12, 0.18, 0.85, 0.3),
  ]),
  lose: () => mix(0.5, [at(0, rhodes(55, 0.42, 0.4)), at(0.12, rhodes(50, 0.38, 0.4)), at(0, thud(0.3, 90))]),
  push: () => mix(0.45, [at(0, rhodes(67, 0.35, 0.4)), at(0.13, rhodes(67, 0.32, 0.36))]),
  blackjack: () => mix(1.9, [
    ...chord(brass, [58, 62, 65, 69], 0, 0.24, 0.24), ...chord(brass, [60, 64, 67, 71, 74], 0.24, 1.1, 0.22),
    ...run(bell, [84, 88, 91, 95, 98], 0.26, 0.06, 1.1, 0.24), at(0, kick()), at(0.24, snare(0.35)),
  ]),
  'rocket-launch': () => mix(1.6, [
    at(0, noise({ dur: 1.6, amp: 0.7, seed: 71, color: 'brown', sweep: [120, 900, 0.7], attack: 0.08, release: 0.6 })),
    at(0, noise({ dur: 1.6, amp: 0.35, seed: 72, sweep: [600, 4200, 0.8], attack: 0.2, release: 0.7 })), at(0, thud(0.9, 70)),
  ]),
  explosion: () => mix(1.9, [
    at(0, noise({ dur: 1.9, amp: 1, seed: 81, color: 'brown', lp: 900, attack: 0.002, tau: 0.42 })),
    at(0, noise({ dur: 0.5, amp: 0.7, seed: 82, hp: 500, lp: 6000, attack: 0.001, tau: 0.09 })),
    at(0, tone({ f: 95, f1: 32, dur: 1.1, amp: 0.9, attack: 0.002, release: 0.5 })),
    ...shuffleTimes(83, 22, 1.4).map((t, k) => at(0.1 + t, click(90 + k, 0.35 * (1 - t / 1.6), 1800))),
  ]),
};

/** Loops: seconds per cycle and one seamless cycle. */
export const CASINO_LOOPS = {
  'wheel-roll': { seconds: 2.4, make: () => loopable(wobble(mix(2.8, [
    at(0, noise({ dur: 2.8, amp: 0.6, seed: 51, color: 'pink', bp: [780, 1.1], attack: 0, release: 0.001 })),
    at(0, noise({ dur: 2.8, amp: 0.25, seed: 52, bp: [2900, 2.4], attack: 0, release: 0.001 })),
  ]), { seed: 5, rates: [2.5, 5, 7.5], depth: 0.35 }), 2.4) },
  'reel-spin': { seconds: 1.2, make: () => mix(1.2, [
    at(0, loopable(noise({ dur: 1.5, amp: 0.16, seed: 61, bp: [1300, 0.8], attack: 0, release: 0.001 }), 1.2)),
    ...Array.from({ length: 24 }, (_, k) => at(k * 0.05, mix(0.05, [at(0, click(k % 4, 0.35, 1500)), at(0, thud(0.16, 210 + (k % 3) * 25))]))),
  ]) },
  'rocket-hum': { seconds: 2, make: () => mix(2, [
    at(0, loopable(noise({ dur: 2.4, amp: 0.5, seed: 91, color: 'brown', bp: [210, 0.8], attack: 0, release: 0.001 }), 2)),
    at(0, tone({ f: 110, dur: 2, amp: 0.16, attack: 0, release: 0.0001, partials: [[1, 1], [2, 0.5], [3, 0.25]] })),
  ]) },
};
