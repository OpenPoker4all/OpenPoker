// SPDX-License-Identifier: AGPL-3.0-only
// While an organizer's free week runs, the server waives every setup fee and table hour.
// The host form says so in place of the prices, which would otherwise promise a charge
// that is never made. The server alone decides what is charged.
import type { OrganizerFreeWeekStatus } from './organizer-billing-api';

export type HostKind = 'cash' | 'tournament' | 'spin';

export function freeWeekCoversHosting(week: OrganizerFreeWeekStatus | null | undefined, now = Date.now()): boolean {
  if (!week?.active || !week.expires_at) return false;
  return Date.parse(week.expires_at) > now;
}

export const FREE_WEEK_HOST_NOTE: Readonly<Record<HostKind, string>> = Object.freeze({
  cash: 'Free during your Organizer free week: no setup fee and no hourly charge. The table is created paused; start it in Organiser.',
  tournament: 'Free during your Organizer free week: no setup or rescheduling fee.',
  spin: 'Free during your Organizer free week: no setup or rescheduling fee.',
});

const WHAT: Readonly<Record<HostKind, string>> = Object.freeze({ cash: 'table', tournament: 'tournament', spin: 'Spin & Go' });

export function freeWeekHostConfirm(kind: HostKind, name: string): string {
  return `Create ${WHAT[kind]} “${name}”? It is free during your Organizer free week.`;
}

export const FREE_WEEK_START_LABEL = 'Start · free this week';

export function freeWeekStartConfirm(name: string): string {
  return `Start “${name}”? Table hours are free during your Organizer free week.`;
}

export const FREE_WEEK_EDIT_LABEL = 'Edit table (free this week · New ID)';

export function freeWeekEditConfirm(name: string, tableId: string): string {
  return `Edit “${name}”? It is free during your Organizer free week. This retires Table ID ${tableId} and mints a NEW immutable Table ID.`;
}

export const FREE_WEEK_RESCHEDULE_LABEL = 'Reschedule (free this week)';

export function freeWeekRescheduleConfirm(name: string, when?: string): string {
  return `Reschedule “${name}”${when ? ` to ${when}` : ''}? It is free during your Organizer free week.`;
}

/** The cash hourly summary while the week covers table hours: no price until the week ends. */
export const FREE_WEEK_HOURS_NOTE = 'Table hours are free during your Organizer free week. Hourly charges start only after it ends.';

/** A cash table's state in the hosted list while the week covers its hours. */
export function freeWeekTableStatus(state: 'active' | 'stopped' | 'ready'): string {
  return `${state} (free this week)`;
}
