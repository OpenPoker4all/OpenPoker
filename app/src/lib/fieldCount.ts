// How many players an event or the tables have, always saying how many of them are bots.
import { appLocale } from './appLocale.ts';

type Field = { readonly entrants?: number | null; readonly bots?: number | null };
type Seats = { readonly players: number; readonly bots?: number };

const count = (value: unknown) => Math.max(0, Math.floor(Number(value)) || 0);
const shown = (value: number) => value.toLocaleString(appLocale());

/** "2 + 118 BOT" for a mixed field, "54 BOT" when only bots entered, "7" without bots. */
export function fieldLabel(field: Field): string {
  const entrants = count(field.entrants);
  const bots = Math.min(entrants, count(field.bots));
  if (!bots) return shown(entrants);
  const people = entrants - bots;
  return people ? `${shown(people)} + ${shown(bots)} BOT` : `${shown(bots)} BOT`;
}

/** "379 at the tables (378 BOT)", or null when nobody is seated. */
export function crowdLabel(tables: readonly Seats[]): string | null {
  const players = tables.reduce((sum, table) => sum + count(table.players), 0);
  const bots = tables.reduce((sum, table) => sum + count(table.bots), 0);
  if (!players) return null;
  return `${shown(players)} at the tables${bots ? ` (${shown(bots)} BOT)` : ''}`;
}
