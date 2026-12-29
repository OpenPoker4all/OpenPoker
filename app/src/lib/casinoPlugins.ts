// The original casino games as Marketplace plugins; the server list is server/casino-marketplace-plugins.js.
import { CREATOR_NAME } from './creator.ts';

const TABLE_GAMES = ['blackjack', 'roulette', 'baccarat', 'dragontiger', 'sicbo', 'crash'] as const;
const SLOTS = ['olympus-gold', 'disco-cat', 'robo-rush', 'clover-cash', 'seven-samurai', 'wild-jungle'] as const;

export type CasinoPluginId = `casino-${typeof TABLE_GAMES[number]}` | `slot-${typeof SLOTS[number]}`;
type CasinoPluginMeta = Readonly<{ creator: string; launchPath: string; art: string }>;

export const CASINO_PLUGINS = Object.freeze(Object.fromEntries([
  ...TABLE_GAMES.map((game) => [`casino-${game}`, { creator: CREATOR_NAME, launchPath: `/casino?game=${game}`, art: `/assets/ui/casino-games/casino-${game}.webp` }]),
  ...SLOTS.map((game) => [`slot-${game}`, { creator: CREATOR_NAME, launchPath: `/slots/${game}`, art: `/assets/slots/${game}/cover.webp` }]),
])) as Readonly<Record<CasinoPluginId, CasinoPluginMeta>>;

export const CASINO_PLUGIN_IDS = Object.freeze(Object.keys(CASINO_PLUGINS) as CasinoPluginId[]);

export function casinoPluginMeta(id: string): CasinoPluginMeta | undefined {
  return Object.hasOwn(CASINO_PLUGINS, id) ? CASINO_PLUGINS[id as CasinoPluginId] : undefined;
}
