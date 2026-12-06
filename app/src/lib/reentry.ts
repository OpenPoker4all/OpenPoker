import { appLocale } from './appLocale.ts';
export type ReentryOffer = { entry: number; maxEntries: number | null; buyin: number; fee: number };

/** The re-entry prompt's lines: which entry this is, and its price in the event's wallet. */
export function reentryPromptText(offer: ReentryOffer, walletKind: string | undefined, formatMoney: (cents: number) => string) {
  const entryLine = offer.maxEntries ? `Entry ${offer.entry} of ${offer.maxEntries}` : `Entry ${offer.entry}`;
  const chips = (n: number) => n.toLocaleString(appLocale());
  const price = walletKind === 'play_money'
    ? `${chips(offer.buyin)}${offer.fee ? ` + ${chips(offer.fee)}` : ''} chips`
    : offer.fee ? `${formatMoney(offer.buyin)} + ${formatMoney(offer.fee)}` : formatMoney(offer.buyin);
  return { entryLine, price };
}
