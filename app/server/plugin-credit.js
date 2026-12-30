// SPDX-License-Identifier: AGPL-3.0-only
import { casinoMarketplacePlugin } from './casino-marketplace-plugins.js';
import { DIAMOND_PLUGIN_PRODUCT } from './diamond-plugin.js';

/** Who made a bundled plug-in and, for a game, where it opens. Empty for any other product. */
export function pluginCredit(id) {
  const game = casinoMarketplacePlugin(id);
  if (game) return { creator: game.creator, play_path: game.play_path };
  return id === DIAMOND_PLUGIN_PRODUCT.id ? { creator: DIAMOND_PLUGIN_PRODUCT.creator } : {};
}
