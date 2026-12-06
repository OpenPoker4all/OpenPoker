import type { LobbyTable } from './api';
import { cashChips } from './organizer-chips-api';
import { playMoney } from './tournamentMoney';
import { appLocale } from './appLocale';

/** A table's blinds as shown: Play Money never carries a "$"; organizer tables are in Cash Chips. */
export function tableStakes(t: Pick<LobbyTable, 'sb' | 'bb' | 'chip_economy'>, compact = false): string {
  if (t.chip_economy) return `${Math.round(t.sb || 0).toLocaleString(appLocale())}/${cashChips(t.bb)}`;
  return `${playMoney(t.sb, compact)}/${playMoney(t.bb, compact)}`;
}
