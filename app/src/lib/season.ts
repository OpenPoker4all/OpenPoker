// The seasonal layer over the desktop home hero, driven by the date: each month has its own set of
// light falling (or rising, or twinkling) particles and gold ornaments hung on the hero's frame.
// December is snow and baubles.

export type ParticleShape = 'snow' | 'confetti' | 'heart' | 'clover' | 'petal' | 'sparkle' | 'star' | 'leaf';
export type OrnamentShape = 'bauble' | 'star' | 'heart' | 'clover' | 'blossom' | 'sun' | 'leaf';
export type Drift = 'fall' | 'rise' | 'twinkle';

export type Season = {
  key: string;
  label: string;
  particle: ParticleShape;
  drift: Drift;
  colors: readonly string[];
  ornament: OrnamentShape;
};

const GOLD = '#f2c45c';

/** One set per month, January first. */
export const SEASONS: readonly Season[] = [
  { key: 'new-year', label: 'New Year', particle: 'confetti', drift: 'fall', colors: [GOLD, '#fff1c2', '#d9dde4'], ornament: 'star' },
  { key: 'hearts', label: 'Valentine', particle: 'heart', drift: 'rise', colors: ['#ff6b81', '#ff9fb0', GOLD], ornament: 'heart' },
  { key: 'clover', label: 'Lucky March', particle: 'clover', drift: 'fall', colors: ['#4fd17a', '#9be7a9', GOLD], ornament: 'clover' },
  { key: 'blossom', label: 'Spring', particle: 'petal', drift: 'fall', colors: ['#ffc2d6', '#ffe3ec', '#ff9cbf'], ornament: 'blossom' },
  { key: 'bloom', label: 'May bloom', particle: 'petal', drift: 'fall', colors: ['#d9b8ff', '#f1e4ff', '#ffd6f0'], ornament: 'blossom' },
  { key: 'sun', label: 'Summer', particle: 'sparkle', drift: 'twinkle', colors: [GOLD, '#fff1c2', '#ffd27a'], ornament: 'sun' },
  { key: 'fireworks', label: 'Midsummer', particle: 'star', drift: 'twinkle', colors: ['#ff5a5f', '#6aa8ff', GOLD], ornament: 'star' },
  { key: 'late-sun', label: 'Late summer', particle: 'sparkle', drift: 'twinkle', colors: ['#ffb45c', '#fff1c2', GOLD], ornament: 'sun' },
  { key: 'early-leaves', label: 'Early autumn', particle: 'leaf', drift: 'fall', colors: ['#c9b04a', '#e0c36a', '#9bb04a'], ornament: 'leaf' },
  { key: 'leaves', label: 'Autumn', particle: 'leaf', drift: 'fall', colors: ['#ff8a2a', '#e8582a', GOLD], ornament: 'leaf' },
  { key: 'late-leaves', label: 'Late autumn', particle: 'leaf', drift: 'fall', colors: ['#b8662a', '#d99a3a', GOLD], ornament: 'leaf' },
  { key: 'snow', label: 'Winter', particle: 'snow', drift: 'fall', colors: ['#ffffff', '#eef4ff', '#dfe9ff'], ornament: 'bauble' },
];

export function seasonFor(now: Date): Season {
  return SEASONS[now.getMonth()];
}

export type Particle = { x: number; size: number; delay: number; duration: number; sway: number; spin: number; color: string };

export const PARTICLE_COUNT = 22;

/**
 * Fixed, spread-out particle placements (no randomness, so the layer looks the same on every load
 * and in tests). x is a percentage across the hero; delay is negative so the layer starts mid-fall.
 */
export function seasonParticles(season: Season, count = PARTICLE_COUNT): Particle[] {
  return Array.from({ length: count }, (_, i) => {
    const duration = season.drift === 'twinkle' ? 2.6 + ((i * 7) % 5) * 0.5 : 9 + ((i * 5) % 7) * 1.1;
    return {
      x: Math.round(((i * 61 + 13) % 100) * 10) / 10,
      size: (season.particle === 'snow' ? 5 : 9) + ((i * 3) % 5) * (season.particle === 'snow' ? 1.5 : 2),
      delay: -Math.round(((i * 13) % 17) / 17 * duration * 10) / 10,
      duration: Math.round(duration * 10) / 10,
      sway: ((i * 11) % 5) * 6 - 12,
      spin: ((i * 7) % 3 - 1) * 240,
      color: season.colors[i % season.colors.length],
    };
  });
}

/** Where the ornaments hang on the hero frame: share of the width and string length in px. */
export const ORNAMENTS: readonly { x: number; drop: number; size: number }[] = [
  { x: 64, drop: 30, size: 30 },
  { x: 73, drop: 52, size: 38 },
  { x: 82, drop: 20, size: 26 },
  { x: 91, drop: 40, size: 34 },
];
