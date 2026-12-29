// SPDX-License-Identifier: AGPL-3.0-only
// Words for the admin timeline and version lists. Kept free of React so it can be tested directly.
import { appLocale } from './appLocale.ts';
import { playMoney } from './tournamentMoney.ts';

const MONEY_FIELDS = new Set(['sb', 'bb', 'ante', 'min_buyin', 'max_buyin', 'buyin', 'fee', 'gtd', 'bounty', 'addon_fee', 'rake_cap', 'default_balance', 'welcome_bonus', 'deposit_max', 'deposit_daily_max']);
const FLAGS = new Set(['enabled', 'featured', 'active', 'play_money', 'opt_in']);
const LONGEST_VALUE = 120;
const ISO_TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$/;

const NAMES: Record<string, string> = { sb: 'Small blind', bb: 'Big blind', min_buyin: 'Smallest buy-in', max_buyin: 'Largest buy-in', buyin: 'Buy-in', gtd: 'Guarantee' };

/** "save_table" and "max_buyin" as words. */
export const plainName = (name: string) => {
  if (Object.hasOwn(NAMES, name)) return NAMES[name];
  const words = name.replace(/^admin_/, '').replace(/_/g, ' ').trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** One stored value as a person reads it. Whole-chip events keep the plain number. */
export function plainValue(field: string, value: unknown, inWholeChips = false): string {
  if (value === null || value === undefined || value === '') return '—';
  if (typeof value === 'boolean' || (FLAGS.has(field) && (value === 0 || value === 1))) return value ? 'On' : 'Off';
  if (typeof value === 'number' && MONEY_FIELDS.has(field) && !inWholeChips) return playMoney(value);
  if (typeof value === 'string' && ISO_TIME.test(value)) return new Date(value).toLocaleString(appLocale(), { dateStyle: 'medium', timeStyle: 'short' });
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return text.length > LONGEST_VALUE ? `${text.slice(0, LONGEST_VALUE)}…` : text;
}

/** An amount in its own unit: Play Money is stored in hundredths, tickets and gems are not. */
export const amountText = (currency: string, amount: number) => {
  const text = currency === 'USD' ? playMoney(amount) : `${amount} ${currency}`;
  return amount > 0 ? `+${text}` : text;
};

/** What the ledger's currency codes mean to a person. "USD" and "PLAY" are both the Play Money wallet. */
const WALLET_NAMES: Record<string, string> = { USD: 'Play Money', PLAY: 'Play Money', TICKET: 'Tickets', GEM: 'Gems' };
export const walletName = (currency: string) => WALLET_NAMES[currency] ?? currency;

/** A ledger amount in its own unit: "USD" rows are in hundredths, "PLAY" rows are whole, tickets and gems are counts. */
export const walletAmount = (currency: string, amount: number) => {
  if (currency === 'USD') return playMoney(amount);
  if (currency === 'PLAY') return playMoney(amount * 100);
  return amount.toLocaleString(appLocale());
};

type Change = { from: unknown; to: unknown };

/** What an audit row recorded: its changed fields, or its text as it was written. */
export function recordedChanges(detail: unknown): { changes: [string, Change][]; text: string } {
  const text = String(detail ?? '');
  try {
    const value = JSON.parse(text);
    const changes = value?.changes ?? value;
    const entries = Object.entries(changes ?? {}).filter((entry): entry is [string, Change] => Boolean(entry[1]) && typeof entry[1] === 'object' && 'from' in (entry[1] as object) && 'to' in (entry[1] as object));
    if (entries.length) return { changes: entries, text: '' };
    if (value && typeof value === 'object') {
      return { changes: [], text: Object.entries(value).filter(([, item]) => item !== null && typeof item !== 'object').map(([key, item]) => `${plainName(key)}: ${plainValue('', item)}`).join(' · ') };
    }
  } catch { /* plain text */ }
  return { changes: [], text };
}
