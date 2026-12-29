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

/** What a drawn card looks like away from the page's styles, in the peel. Mirrors card-art.css. */
export type CardLook = Readonly<{ layout: CardFront['layout']; ink: string; mark: string; paper: string }>;

const INK = Object.freeze({ dark: '#16131a', red: '#c4162a', blue: '#1c58c6', green: '#14803c' });
const PAPER = '#fdfcf9';
const GOLD_PAPER = '#f0d493';
const WHITE = '#ffffff';

/** The look of one suit in the saved design. Text designs peel with the default drawn face. */
export function cardLookOf(suit: string, id: string, fourColorMode: boolean): CardLook {
  const front = cardFrontOf(id) ?? FRONTS.official;
  const four = front.four || (fourColorMode && !['official-gold', 'official-two', 'official-filled', 'official-four', 'official-classic-four'].includes(id));
  const red = suit === 'h' || suit === 'd';
  const ink = four && suit === 'd' ? INK.blue : four && suit === 'c' ? INK.green : red ? INK.red : INK.dark;
  if (front.layout === 'filled') return { layout: front.layout, ink, mark: WHITE, paper: ink };
  return { layout: front.layout, ink, mark: ink, paper: id === 'official-gold' ? GOLD_PAPER : PAPER };
}
