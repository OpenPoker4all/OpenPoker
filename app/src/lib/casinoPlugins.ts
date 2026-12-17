export const CASINO_PLUGIN_IDS = [
  'casino-blackjack',
  'casino-roulette',
  'casino-baccarat',
  'casino-dragontiger',
  'casino-sicbo',
  'casino-crash',
] as const;

export type CasinoPluginId = typeof CASINO_PLUGIN_IDS[number];

type CasinoPluginMeta = { creator: 'DansiDanutz'; launchPath: string };

export const CASINO_PLUGINS: Record<CasinoPluginId, CasinoPluginMeta> = {
  'casino-blackjack': { creator: 'DansiDanutz', launchPath: '/casino?game=blackjack' },
  'casino-roulette': { creator: 'DansiDanutz', launchPath: '/casino?game=roulette' },
  'casino-baccarat': { creator: 'DansiDanutz', launchPath: '/casino?game=baccarat' },
  'casino-dragontiger': { creator: 'DansiDanutz', launchPath: '/casino?game=dragontiger' },
  'casino-sicbo': { creator: 'DansiDanutz', launchPath: '/casino?game=sicbo' },
  'casino-crash': { creator: 'DansiDanutz', launchPath: '/casino?game=crash' },
};

export function casinoPluginMeta(id: string): CasinoPluginMeta | undefined {
  return CASINO_PLUGINS[id as CasinoPluginId];
}
