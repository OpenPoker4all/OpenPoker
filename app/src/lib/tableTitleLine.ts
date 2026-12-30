import { appLocale } from './appLocale.ts';
import { playName } from './tournamentMoney.ts';
export type TitleLineInput = { name: string; buyin?: number | null; fee?: number | null; sb: number; bb: number; tableIndex?: number };

/** GG's table title: event · buy-in · blinds · table. The buy-in is left out when free or unknown. */
export function tableTitleLine(t: TitleLineInput, walletKind: string | undefined, formatMoney: (cents: number) => string): string {
  const buyin = Number(t.buyin) || 0;
  const fee = Number(t.fee) || 0;
  const chips = (n: number) => n.toLocaleString(appLocale());
  const price = buyin + fee <= 0 ? null
    : walletKind === 'play_money' || walletKind === 'organizer_chips'
      ? `${chips(buyin)}${fee ? ` + ${chips(fee)}` : ''} ${walletKind === 'organizer_chips' ? 'Cash Chips' : 'Play Money'}`
      : formatMoney(buyin + fee);
  return [playName(t.name), price && `Buy-in ${price}`, `Blinds ${chips(t.sb)} | ${chips(t.bb)}`, `Table ${t.tableIndex || 1}`]
    .filter(Boolean).join(' · ');
}
