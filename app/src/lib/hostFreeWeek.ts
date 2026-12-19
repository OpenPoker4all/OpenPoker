// SPDX-License-Identifier: AGPL-3.0-only
// While an organizer's free week runs, the server waives every setup fee and table hour.
// The host form says so in place of the prices, which would otherwise promise a charge
// that is never made. The server alone decides what is charged.
import type { OrganizerFreeWeekStatus } from './organizer-billing-api';

export type HostKind = 'cash' | 'tournament' | 'spin';
type Week = OrganizerFreeWeekStatus | null | undefined;

/** Translates an English text or template into the player's language: `useI18n().t` in the app. */
export type Translate = (text: string) => string;
const untranslated: Translate = (text) => text;

/** Puts values into a translated template. A value is plain text: it is never read as a template. */
const fill = (template: string, values: Readonly<Record<string, string>>) =>
  template.replace(/\{(\w+)\}/g, (slot, key: string) => values[key] ?? slot);

/** Milliseconds until the week stops covering hosting, or null when it does not cover it now. */
export function freeWeekTimeLeft(week: Week, now = Date.now()): number | null {
  if (!week?.active || !week.expires_at) return null;
  const left = Date.parse(week.expires_at) - now;
  return left > 0 ? left : null;
}

export function freeWeekCoversHosting(week: Week, now = Date.now()): boolean {
  return freeWeekTimeLeft(week, now) !== null;
}

/**
 * Asks the free question while the week covers the action. The server charges from the moment
 * the week ends, so if it ended while that question was open, the price is confirmed as well.
 */
export function confirmFreeOrPaid(week: Week, freeQuestion: string, paidQuestion: string,
  ask: (question: string) => boolean = (question) => window.confirm(question), now: () => number = Date.now): boolean {
  if (!freeWeekCoversHosting(week, now())) return ask(paidQuestion);
  if (!ask(freeQuestion)) return false;
  return freeWeekCoversHosting(week, now()) || ask(paidQuestion);
}

/** Sent on the window when an organizer starts the free week, so every open status reloads. */
export const FREE_WEEK_STARTED_EVENT = 'organizer-free-week-started';

export const FREE_WEEK_CLAIM_CONFIRM = 'Start your free Organizer week now? It lasts {n} days and costs nothing.';

export function freeWeekClaimConfirm(days: number, t: Translate = untranslated): string {
  return t(FREE_WEEK_CLAIM_CONFIRM.replace('{n}', String(days)));
}

export const FREE_WEEK_HOST_NOTE: Readonly<Record<HostKind, string>> = Object.freeze({
  cash: 'Free during your Organizer free week: no setup fee and no hourly charge. The table is created paused; start it in Organiser.',
  tournament: 'Free during your Organizer free week: no setup or rescheduling fee.',
  spin: 'Free during your Organizer free week: no setup or rescheduling fee.',
});

export const FREE_WEEK_HOST_CONFIRM: Readonly<Record<HostKind, string>> = Object.freeze({
  cash: 'Create table “{name}”? It is free during your Organizer free week.',
  tournament: 'Create tournament “{name}”? It is free during your Organizer free week.',
  spin: 'Create Spin & Go “{name}”? It is free during your Organizer free week.',
});

export function freeWeekHostConfirm(kind: HostKind, name: string, t: Translate = untranslated): string {
  return fill(t(FREE_WEEK_HOST_CONFIRM[kind]), { name });
}

export const FREE_WEEK_START_LABEL = 'Start · free this week';
export const FREE_WEEK_START_CONFIRM = 'Start “{name}”? Table hours are free during your Organizer free week.';

export function freeWeekStartConfirm(name: string, t: Translate = untranslated): string {
  return fill(t(FREE_WEEK_START_CONFIRM), { name });
}

export const FREE_WEEK_EDIT_LABEL = 'Edit table (free this week · New ID)';
export const FREE_WEEK_EDIT_NOTE = 'Editing is free during your Organizer free week. Saving mints a new immutable Table ID.';
export const FREE_WEEK_EDIT_SAVE_LABEL = 'Save & mint new Table ID (free this week)';
export const FREE_WEEK_EDIT_CONFIRM = 'Edit “{name}”? It is free during your Organizer free week. This retires Table ID {id} and mints a NEW immutable Table ID.';

export function freeWeekEditConfirm(name: string, tableId: string, t: Translate = untranslated): string {
  return fill(t(FREE_WEEK_EDIT_CONFIRM), { name, id: tableId });
}

export const FREE_WEEK_RESCHEDULE_LABEL = 'Reschedule (free this week)';
export const FREE_WEEK_RESCHEDULE_CONFIRM = 'Reschedule “{name}”? It is free during your Organizer free week.';
export const FREE_WEEK_RESCHEDULE_AT_CONFIRM = 'Reschedule “{name}” to {when}? It is free during your Organizer free week.';

export function freeWeekRescheduleConfirm(name: string, when?: string, t: Translate = untranslated): string {
  return when ? fill(t(FREE_WEEK_RESCHEDULE_AT_CONFIRM), { name, when }) : fill(t(FREE_WEEK_RESCHEDULE_CONFIRM), { name });
}

/** The plugin access notice while the week covers it: nothing was paid for this access. */
export const FREE_WEEK_ACCESS_NOTE = 'Included in your Organizer free week until {date}.';

export function freeWeekAccessNote(date: string, t: Translate = untranslated): string {
  return fill(t(FREE_WEEK_ACCESS_NOTE), { date });
}

/** The cash hourly summary while the week covers table hours: no price until the week ends. */
export const FREE_WEEK_HOURS_NOTE = 'Table hours are free during your Organizer free week. Hourly charges start only after it ends.';

/** A cash table's state in the hosted list while the week covers its hours. */
export function freeWeekTableStatus(state: 'active' | 'stopped' | 'ready'): string {
  return `${state} (free this week)`;
}
