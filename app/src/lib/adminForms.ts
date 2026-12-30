// SPDX-License-Identifier: AGPL-3.0-only
// Pure helpers for the admin console: what an edit really changed, paging, and staff access.
import type { StaffRole, User } from './api';
import { playMoney, tournamentMoney } from './tournamentMoney.ts';

type Fields = Record<string, unknown>;

/** Only the edited fields. An admin form must never send back a value it merely displayed. */
export function changedFields<T extends Fields>(shown: T, edited: T, keys: readonly (keyof T & string)[] = Object.keys(edited)): Partial<T> {
  return Object.fromEntries(keys.filter((key) => edited[key] !== shown[key]).map((key) => [key, edited[key]])) as Partial<T>;
}

export const USER_EDIT_FIELDS = ['nick', 'email', 'balance', 'tickets', 'vip_level'] as const;
const LIVE_FIELDS: readonly string[] = ['balance', 'tickets'];

/** The save for a player edit, or null when nothing changed. Live amounts carry the value the form showed. */
export function userEditBody(shown: User, edited: User): Fields | null {
  const changed = changedFields(shown as unknown as Fields, edited as unknown as Fields, USER_EDIT_FIELDS);
  const names = Object.keys(changed);
  if (!names.length) return null;
  const expected = Object.fromEntries(names.filter((name) => LIVE_FIELDS.includes(name)).map((name) => [name, (shown as unknown as Fields)[name]]));
  return { action: 'set', ...changed, ...(Object.keys(expected).length ? { expected } : {}) };
}

/** One page of a list already in memory; an offset past the end (after a filter or a delete) shows the last page. */
export function pageOf<T>(items: readonly T[], offset: number, size: number): { rows: T[]; offset: number } {
  const last = items.length ? Math.floor((items.length - 1) / size) * size : 0;
  const start = Math.min(Math.max(0, offset), last);
  return { rows: items.slice(start, start + size), offset: start };
}

/** A waiting count made of several reads: null when any of them could not be read. */
export function waitingTotal(...counts: (number | null | undefined)[]): number | null {
  return counts.some((count) => count == null) ? null : counts.reduce<number>((sum, count) => sum + (count as number), 0);
}

/** The areas of each staff role, the first one opens by itself. The server decides what each may do (admin-staff.js). */
export const STAFF_SECTIONS: Record<string, readonly string[]> = {
  support: ['support', 'users', 'reports', 'chatmod'],
  community: ['reports', 'users', 'chatmod', 'chat'],
  tournaments: ['tournaments'],
  finance: ['close', 'transactions', 'users'],
  fairplay: ['fairplay', 'reports', 'users'],
  viewer: ['platform'],
};
export const STAFF_ROLE_NAMES: Record<StaffRole, string> = {
  support: 'Support', community: 'Community', tournaments: 'Tournaments', finance: 'Finance', fairplay: 'Fair play', viewer: 'Read only',
};
export const STAFF_ROLE_TEXT: Record<StaffRole, string> = {
  support: 'Answers support requests, handles reports and chat, mutes players and signs them out. Sees email addresses, transactions and payments.',
  community: 'Handles reports and chat, mutes players and sends announcements. Sees balances, but no email addresses or payments.',
  tournaments: 'Pauses, resumes and announces in tournaments, and returns an entry before the start. Never in one they entered.',
  finance: 'Reads transactions and the daily close, and explains differences. Sees email addresses and payments. Cannot change a balance.',
  fairplay: 'Looks at signals and reports, keeps cases, warns players and bans them for up to 7 days. Sees transactions, but no email addresses or payments.',
  viewer: 'Sees server health, live tables and tournaments. Changes nothing.',
};
/** The longest ban staff may give (STAFF_BAN_DAYS in admin-staff.js). */
export const STAFF_BAN_DAYS = 7;
export type HelpAction = 'mute' | 'message' | 'kick_tables' | 'revoke_sessions';
const HELPERS: Record<HelpAction, readonly StaffRole[]> = {
  mute: ['support', 'community'], message: ['support', 'community', 'fairplay'], kick_tables: ['support', 'community', 'fairplay'], revoke_sessions: ['support'],
};
/** Whether this account may help a player in this way, so a button that would be refused is not shown. */
export const canHelp = (user: Pick<User, 'is_admin' | 'staff_role'> | null | undefined, action: HelpAction): boolean =>
  Boolean(user?.is_admin) || HELPERS[action].some((role) => role === user?.staff_role);

type Viewer = Pick<User, 'is_admin' | 'staff_role'> | null | undefined;
const isOneOf = (user: Viewer, ...roles: StaffRole[]) => Boolean(user?.is_admin) || roles.some((role) => role === user?.staff_role);
/** What of a player this account is shown. The server leaves out the rest (staffDossier in admin-staff.js). */
export const drawerSees = (user: Viewer) => ({
  contact: isOneOf(user, 'support', 'finance'), activity: isOneOf(user, 'support', 'finance', 'fairplay'),
  sanctions: isOneOf(user, 'fairplay'), hands: isOneOf(user, 'support', 'fairplay'),
});

/** Admin sections this account may open: null means all of them, an empty list means none. The server enforces the same rule. */
export function adminSections(user: Pick<User, 'is_admin' | 'staff_role'> | null | undefined): readonly string[] | null {
  if (user?.is_admin) return null;
  return STAFF_SECTIONS[user?.staff_role ?? ''] ?? [];
}

export const canOpenAdmin = (user: Pick<User, 'is_admin' | 'staff_role'> | null | undefined): boolean =>
  adminSections(user)?.length !== 0;

/** What a table or tournament form calls each number. Amounts also show the Play Money they come to. */
const FIELD_NAMES: Record<string, string> = {
  sb: 'Small blind, in cents', bb: 'Big blind, in cents', ante: 'Ante, in cents', min_buyin: 'Lowest buy-in, in cents', max_buyin: 'Highest buy-in, in cents',
  seats: 'Seats', buyin: 'Buy-in', fee: 'Fee', gtd: 'Guaranteed prize pool', bounty: 'Bounty', starting_stack: 'Starting chips',
  blind_speed: 'Minutes per blind level', late_reg: 'Late registration, in minutes', max_players: 'Seats per flight',
};
const TABLE_AMOUNTS: readonly string[] = ['sb', 'bb', 'ante', 'min_buyin', 'max_buyin'];
const EVENT_AMOUNTS: readonly string[] = ['buyin', 'fee', 'gtd', 'bounty'];
export function fieldLabel(kind: 'table' | 'tourney', field: string, form: Fields): string {
  const isFlip = form.preset === 'play_flip_go';
  const name = isFlip && field === 'buyin' ? 'Prize contribution per stack' : isFlip && field === 'fee' ? 'Fee per stack' : FIELD_NAMES[field] ?? field.replace(/_/g, ' ');
  const amount = Number(form[field]) || 0;
  if (kind === 'table') return TABLE_AMOUNTS.includes(field) ? `${name} (${playMoney(amount)})` : name;
  // Flip & Go amounts are typed in whole Play Money, so there is nothing to convert.
  return EVENT_AMOUNTS.includes(field) && !isFlip ? `${name} (${tournamentMoney(form, amount)})` : name;
}

/** The title of the form or record that is open. */
const FORM_NAMES: Record<string, string> = { table: 'table', tourney: 'tournament', mission: 'mission' };
export function formTitle(kind: string, isNew: boolean): string {
  if (kind === 'satelliteTarget') return 'Satellite destination';
  if (kind === 'tourneyAudit') return 'Tournament audit';
  return `${isNew ? 'New' : 'Edit'} ${FORM_NAMES[kind] ?? kind}`;
}
