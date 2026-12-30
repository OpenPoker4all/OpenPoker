// SPDX-License-Identifier: AGPL-3.0-only

import { SLOT_GAMES } from './slots.js';

/** The creator of every bundled plug-in. */
export const CREATOR = 'DansiDanutz';

const tableGames = [
  ['casino-blackjack', 'Blackjack', 'Classic 21 against the dealer.', 'blackjack'],
  ['casino-roulette', 'Roulette', 'European single-zero roulette.', 'roulette'],
  ['casino-baccarat', 'Baccarat', 'Choose Player, Banker, or Tie.', 'baccarat'],
  ['casino-dragontiger', 'Dragon Tiger', 'A fast one-card duel.', 'dragontiger'],
  ['casino-sicbo', 'Sic Bo', 'Three dice with classic table bets.', 'sicbo'],
  ['casino-crash', 'Crash', 'Cash out before the multiplier crashes.', 'crash'],
];

const plugin = (id, name, summary, play_path) => Object.freeze({ id, name, summary, creator: CREATOR, play_path });

/** Every original casino game, each its own free plugin: six table games, then the slots. */
export const CASINO_MARKETPLACE_PLUGINS = Object.freeze([
  ...tableGames.map(([id, name, summary, game]) => plugin(id, name, summary, `/casino?game=${game}`)),
  ...SLOT_GAMES.map((game) => plugin(`slot-${game.id}`, game.name, `${game.tagline}.`, `/slots/${game.id}`)),
]);
export const CASINO_MARKETPLACE_PLUGIN_IDS = Object.freeze(CASINO_MARKETPLACE_PLUGINS.map((p) => p.id));

const byId = new Map(CASINO_MARKETPLACE_PLUGINS.map((p) => [p.id, p]));

export function casinoMarketplacePlugin(id) {
  return byId.get(id) || null;
}
