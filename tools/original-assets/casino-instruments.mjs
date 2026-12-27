// Instruments for the casino sound set, built only from the deterministic kit in sound-dsp.mjs.
import { tone, noise, mix, at, midi, rng } from './sound-dsp.mjs';

const hz = (note) => midi(note);

export const bell = (note, dur = 0.9, amp = 0.4) => tone({
  f: hz(note), dur, amp, attack: 0.001, tau: dur * 0.32, release: 0.04,
  partials: [[1, 1], [2.01, 0.45, 0.7], [3.02, 0.22, 0.45], [5.4, 0.12, 0.2]],
});
export const pluck = (note, dur = 0.7, amp = 0.45) => tone({
  f: hz(note), dur, amp, attack: 0.002, tau: dur * 0.28, release: 0.05,
  partials: [[1, 1], [2, 0.55, 0.6], [3, 0.3, 0.4], [4, 0.18, 0.3], [5, 0.1, 0.2]],
});
export const marimba = (note, dur = 0.45, amp = 0.5) => mix(dur, [
  at(0, tone({ f: hz(note), dur, amp, attack: 0.001, tau: 0.13, partials: [[1, 1], [3.98, 0.32, 0.3], [9.8, 0.08, 0.12]] })),
  at(0, noise({ dur: 0.012, amp: amp * 0.2, seed: note, lp: 1800, tau: 0.004 })),
]);
export const rhodes = (note, dur = 1.6, amp = 0.28) => tone({
  f: hz(note), dur, amp, attack: 0.006, tau: dur * 0.5, release: 0.12, vib: 0.0015, vibRate: 4.6,
  partials: [[1, 1], [2, 0.18, 0.5], [3, 0.07, 0.4], [14, 0.05, 0.06]],
});
export const bass = (note, dur = 0.4, amp = 0.6) => tone({
  f: hz(note), dur, amp, attack: 0.004, tau: dur * 0.75, release: 0.03,
  partials: [[1, 1], [2, 0.45, 0.7], [3, 0.2, 0.5], [4, 0.09, 0.4]],
});
export const saw = (note, dur = 0.2, amp = 0.35, tau = dur * 0.6) => tone({
  f: hz(note), dur, amp, attack: 0.003, tau, release: 0.02,
  partials: [1, 2, 3, 4, 5, 6, 7, 8].map((k) => [k, 1 / k, 1 / Math.sqrt(k)]),
});
export const brass = (note, dur = 0.5, amp = 0.35) => tone({
  f: hz(note), dur, amp, attack: 0.03, tau: dur * 1.4, release: 0.08, vib: 0.003, vibRate: 5.4,
  partials: [[1, 0.8], [2, 1, 0.9], [3, 0.75, 0.8], [4, 0.45, 0.6], [5, 0.28, 0.5], [6, 0.15, 0.4]],
});
export const pad = (note, dur = 2, amp = 0.16) => mix(dur, [-0.06, 0, 0.07].map((cents) => at(0, tone({
  f: hz(note + cents), dur, amp, attack: dur * 0.25, release: dur * 0.35, vib: 0.002, vibRate: 3.1,
  partials: [[1, 1], [2, 0.3], [3, 0.12]],
}))));
export const flute = (note, dur = 0.5, amp = 0.32) => mix(dur, [
  at(0, tone({ f: hz(note), dur, amp, attack: 0.05, release: 0.09, vib: 0.006, vibRate: 5.2, partials: [[1, 1], [2, 0.22], [3, 0.08]] })),
  at(0, noise({ dur, amp: amp * 0.16, seed: note * 3, bp: [hz(note) * 2, 3], attack: 0.03, release: 0.08 })),
]);
export const kick = (amp = 0.9) => mix(0.28, [
  at(0, tone({ f: 130, f1: 44, dur: 0.28, amp, attack: 0.001, release: 0.12, partials: [[1, 1]] })),
  at(0, noise({ dur: 0.012, amp: amp * 0.3, seed: 5, lp: 3000, tau: 0.003 })),
]);
export const hat = (amp = 0.2, dur = 0.05, seed = 7) => noise({ dur, amp, seed, hp: 7000, attack: 0.0005, tau: dur * 0.35 });
export const snare = (amp = 0.45) => mix(0.2, [
  at(0, noise({ dur: 0.2, amp, seed: 11, hp: 1400, tau: 0.05 })),
  at(0, tone({ f: 190, dur: 0.12, amp: amp * 0.6, attack: 0.001, tau: 0.03 })),
]);
export const drum = (f = 78, amp = 0.9, dur = 0.7) => mix(dur, [
  at(0, tone({ f: f * 1.5, f1: f, dur, amp, attack: 0.001, tau: 0.2, partials: [[1, 1], [1.59, 0.4, 0.5], [2.14, 0.2, 0.4]] })),
  at(0, noise({ dur: 0.05, amp: amp * 0.35, seed: Math.round(f), lp: 900, tau: 0.014 })),
]);
export const shaker = (amp = 0.14, seed = 21) => noise({ dur: 0.07, amp, seed, hp: 4800, attack: 0.02, release: 0.04 });
export const clank = (amp = 0.3, f = 640) => tone({
  f, dur: 0.16, amp, attack: 0.0005, tau: 0.035, partials: [[1, 1], [1.83, 0.7], [2.71, 0.5], [4.3, 0.35]],
});

/** A gold coin ringing. */
export function coin(seed, amp = 0.4) {
  const f = 3100 * (0.92 + rng(seed)() * 0.2);
  return tone({ f, dur: 0.32, amp, attack: 0.0005, tau: 0.075, partials: [[1, 1], [1.52, 0.6, 0.8], [2.31, 0.35, 0.5]] });
}

/** Coins over [from, to]; `ease` above 1 bunches them at the start. */
export function coins(seed, count, from, to, amp = 0.35, ease = 1) {
  const r = rng(seed);
  return Array.from({ length: count }, (_, k) => at(
    from + (to - from) * ((k + r() * 0.8) / count) ** ease, coin(seed * 17 + k, amp * (0.5 + r() * 0.5)),
  ));
}

/** A run of notes, `gap` seconds apart. */
export const run = (instrument, notes, start, gap, dur, amp) => notes.map((n, k) => at(start + k * gap, instrument(n, dur, amp)));
export const chord = (instrument, notes, start, dur, amp) => notes.map((n) => at(start, instrument(n, dur, amp)));
