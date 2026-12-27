// Art and live facts for the OpenPlayers Originals slot tiles.
import type { SlotGame, WinnerRow } from './slotGames';

/** Every original slot has its own cover: its scene with its wild and two premium symbols. */
const COVERS: ReadonlySet<string> = new Set(['olympus-gold', 'disco-cat', 'robo-rush', 'clover-cash', 'seven-samurai', 'wild-jungle']);

/** A tile's art: its cover when it has one, else its emblem on a lit stage. */
export function slotArt(id: string): { src: string; scene: boolean } {
  return COVERS.has(id) ? { src: `/assets/slots/${id}/cover.webp`, scene: true } : { src: `/assets/slots/${id}.svg`, scene: false };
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
