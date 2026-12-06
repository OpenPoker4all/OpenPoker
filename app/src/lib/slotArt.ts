// Art and live facts for the OpenPlayers Originals slot tiles.
import type { SlotGame, WinnerRow } from './slotGames';

/** The 3D casino scenes the home page's casino row uses, by game (wordless art; names are live text). */
const SCENES: Readonly<Record<string, string>> = {
  'olympus-gold': '/assets/ui/creatives/casino-olympus-gold.webp',
  'disco-cat': '/assets/ui/creatives/casino-disco-cat.webp',
  'robo-rush': '/assets/ui/creatives/casino-robo-rush.webp',
  'clover-cash': '/assets/ui/creatives/casino-clover-cash.webp',
};

/** A tile's art: its 3D scene when it has one, else its emblem on a lit stage. */
export function slotArt(id: string): { src: string; scene: boolean } {
  const scene = SCENES[id];
  return scene ? { src: scene, scene: true } : { src: `/assets/slots/${id}.svg`, scene: false };
}

export type TopWinCard = { amount: string; note: string; empty: boolean };

/** "Top win today": the leader, or an open invitation when nobody has won yet. */
export function topWinCard(top: WinnerRow | null, format: (cents: number) => string, gameName: (memo: string) => string): TopWinCard {
  if (top) return { amount: format(top.amount), note: `${top.nick} · ${gameName(top.memo)}`, empty: false };
  return { amount: 'Be the first', note: 'No wins yet today. The first one tops the board.', empty: true };
}

/** The game a first-spin button opens: the featured one, else the first. */
export function firstSpinGame(games: readonly SlotGame[]): SlotGame | null {
  return games.find((g) => g.badge === 'FEATURED') || games[0] || null;
}
