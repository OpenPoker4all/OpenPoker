/** The drawn card designs a player can pick for poker. */
export type CardFront = Readonly<{ layout: 'simple' | 'pips' | 'filled'; four: boolean }>;

const FRONTS: Readonly<Record<string, CardFront>> = Object.freeze({
  official: { layout: 'simple', four: false },
  'official-classic-four': { layout: 'pips', four: true },
  'official-four': { layout: 'simple', four: true },
  'official-gold': { layout: 'simple', four: false },
  'official-filled': { layout: 'filled', four: true },
  'official-two': { layout: 'simple', four: false },
});

/** The drawn design behind a saved choice, or null for the plain text designs. */
export function cardFrontOf(id: string): CardFront | null {
  if (!id.startsWith('official')) return null;
  return FRONTS[id] ?? FRONTS.official;
}
