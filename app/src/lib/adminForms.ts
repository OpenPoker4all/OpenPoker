// SPDX-License-Identifier: AGPL-3.0-only
// Pure helpers for the admin console: what an edit really changed, paging, and staff access.
import type { User } from './api';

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

const STAFF_SECTIONS: Record<string, readonly string[]> = { support: ['support', 'users', 'reports', 'chatmod'] };

/** Admin sections this account may open: null means all of them, an empty list means none. The server enforces the same rule. */
export function adminSections(user: Pick<User, 'is_admin' | 'staff_role'> | null | undefined): readonly string[] | null {
  if (user?.is_admin) return null;
  return STAFF_SECTIONS[user?.staff_role ?? ''] ?? [];
}

export const canOpenAdmin = (user: Pick<User, 'is_admin' | 'staff_role'> | null | undefined): boolean =>
  adminSections(user)?.length !== 0;
