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

/** What the organizer agreed to: an action that costs nothing, or its quoted fee. */
export type FeeConsent = 'free' | 'paid';
type Ask = (question: string) => boolean;
const confirmInBrowser: Ask = (question) => window.confirm(question);

/**
 * Asks the free question while the week covers the action. The server charges from the moment
 * the week ends, so if it ended while that question was open, the price is confirmed as well.
 * Returns what was agreed to, or `null` when the organizer said no.
 */
export function confirmFreeOrPaid(week: Week, freeQuestion: string, paidQuestion: string,
  ask: Ask = confirmInBrowser, now: () => number = Date.now): FeeConsent | null {
  if (!freeWeekCoversHosting(week, now())) return ask(paidQuestion) ? 'paid' : null;
  if (!ask(freeQuestion)) return null;
  if (freeWeekCoversHosting(week, now())) return 'free';
  return ask(paidQuestion) ? 'paid' : null;
}

/** The code billing answers with when an action confirmed as free would now be charged. */
// What an organizer is asked before an action. A plain question quotes its own fee, if any.
// `free`/`paid` asks the free question while the free week covers the action. `noFee` is asked
// whatever the week says, for an action that costs nothing if it arrives in time: a resume inside an
// hour already paid.
export type FeeQuestion = string | { free: string; paid: string } | { noFee: string; paid: string };

export function askFeeQuestion(question: FeeQuestion, week: Week, ask: Ask = confirmInBrowser, now: () => number = Date.now): FeeConsent | null {
  if (typeof question === 'string') return ask(question) ? 'paid' : null;
  if ('noFee' in question) return ask(question.noFee) ? 'free' : null;
  return confirmFreeOrPaid(week, question.free, question.paid, ask, now);
}

export const paidQuestionOf = (question: FeeQuestion): string => (typeof question === 'string' ? question : question.paid);

export const FREE_WEEK_ENDED_CODE = 'free_week_ended';
/** What `sendWithFeeConsent` resolves to when the organizer declines the fee. */
export const FEE_DECLINED = Symbol('fee declined');

/**
 * Sends an action the organizer confirmed. This page's clock decides which question was asked, but
 * billing decides the charge with its own, so a free confirmation is sent as free-only: if the week
 * ended on the way, billing refuses it uncharged, and the fee is confirmed before it is sent again.
 */
export async function sendWithFeeConsent<T>(consent: FeeConsent, paidQuestion: string,
  send: (freeWeekOnly: boolean) => Promise<T>, ask: Ask = confirmInBrowser): Promise<T | typeof FEE_DECLINED> {
  if (consent === 'paid') return send(false);
  try {
    return await send(true);
  } catch (failure) {
    if ((failure as { code?: unknown } | null)?.code !== FREE_WEEK_ENDED_CODE) throw failure;
  }
  return ask(paidQuestion) ? send(false) : FEE_DECLINED;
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

// A table made or started free keeps running after the week, and each hour is then charged without
// another question. The free confirmation is the one moment the organizer is asked, so it says so.
export const FREE_WEEK_HOURS_AFTER = 'After the free week ends, each hour a table runs is charged upfront, automatically, from your service credits.';

export function freeWeekHostConfirm(kind: HostKind, name: string, t: Translate = untranslated): string {
  const question = fill(t(FREE_WEEK_HOST_CONFIRM[kind]), { name });
  return kind === 'cash' ? `${question} ${t(FREE_WEEK_HOURS_AFTER)}` : question;
}

export const FREE_WEEK_START_LABEL = 'Start · free this week';
export const FREE_WEEK_START_CONFIRM = 'Start “{name}”? Table hours are free during your Organizer free week.';

export function freeWeekStartConfirm(name: string, t: Translate = untranslated): string {
  return `${fill(t(FREE_WEEK_START_CONFIRM), { name })} ${t(FREE_WEEK_HOURS_AFTER)}`;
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
