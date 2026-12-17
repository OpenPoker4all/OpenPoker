// SPDX-License-Identifier: AGPL-3.0-only

const definitions = [
  ['casino-blackjack', 'Blackjack', 'Classic 21 against the dealer.', 'blackjack'],
  ['casino-roulette', 'Roulette', 'European single-zero roulette.', 'roulette'],
  ['casino-baccarat', 'Baccarat', 'Choose Player, Banker, or Tie.', 'baccarat'],
  ['casino-dragontiger', 'Dragon Tiger', 'A fast one-card duel.', 'dragontiger'],
  ['casino-sicbo', 'Sic Bo', 'Three dice with classic table bets.', 'sicbo'],
  ['casino-crash', 'Crash', 'Cash out before the multiplier crashes.', 'crash'],
];

export const CASINO_MARKETPLACE_PLUGINS = Object.freeze(definitions.map(([id, name, summary, game]) => Object.freeze({
  id,
  name,
  summary,
  creator: 'DansiDanutz',
  play_path: `/casino?game=${game}`,
})));
export const CASINO_MARKETPLACE_PLUGIN_IDS = Object.freeze(CASINO_MARKETPLACE_PLUGINS.map((plugin) => plugin.id));

const byId = new Map(CASINO_MARKETPLACE_PLUGINS.map((plugin) => [plugin.id, plugin]));

export function casinoMarketplacePlugin(id) {
  return byId.get(id) || null;
}
