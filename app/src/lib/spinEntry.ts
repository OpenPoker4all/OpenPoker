import { appLocale } from './appLocale.ts';
type SpinTable = {game:string; seats:number; min_buyin:number; max_buyin:number; chip_economy?:boolean | number};
export const canInsureSpin = (t:SpinTable | null) => !!t && t.game === 'spingold' && !t.chip_economy &&
  t.seats === 3 && t.min_buyin === t.max_buyin && [5000,10000].includes(t.min_buyin);
export const spinTableChips = (n:number | null | undefined, chipUnit:1 | 100 = 100) => ((n || 0) / chipUnit).toLocaleString(appLocale(), {maximumFractionDigits:2});
export const spinChips = (n:number, compact = false) => `${compact ? (n / 100).toLocaleString(appLocale(), {notation:'compact', maximumFractionDigits:1}) : spinTableChips(n)} Play Money`;

// A copied table URL cannot opt another account or browser into a premium.
export function spinEntryIntent(table:string, user:number, stake:number) {
  const key = crypto.randomUUID();
  sessionStorage.setItem('spin-entry:'+key,JSON.stringify({table,user,stake,expires:Date.now()+120000}));
  return key;
}
export function consumeSpinIntent(key:string, table:string, user:number, stake:number) {
  const name='spin-entry:'+key, raw=sessionStorage.getItem(name);
  sessionStorage.removeItem(name);
  if (!raw) return false;
  try {
    const entry=JSON.parse(raw);
    return entry.table===table && entry.user===user && entry.stake===stake && Date.now()<entry.expires;
  } catch { return false; }
}
