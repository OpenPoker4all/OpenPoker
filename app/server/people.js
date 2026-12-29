// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Which accounts are people, as SQL about a `users` row named `u`.
 *
 * The bots of the scheduled tournaments have accounts too. A new one has a password that is no salted hash,
 * but the oldest ones have an ordinary one, so the list of bots decides and the password is a second check.
 */
export const IS_BOT = "(instr(u.password, ':') = 0 OR EXISTS (SELECT 1 FROM play_rotation_bots b WHERE b.user_id = u.id))";
const GUEST = `guest_${'[0-9a-f]'.repeat(8)}-${'[0-9a-f]'.repeat(3)}`;
/** A player with an account of their own: no bot, no guest (anyone can make many), no staff and no administrator. */
export const IS_PLAYER = `u.deleted_at IS NULL AND u.is_admin = 0 AND u.staff_role IS NULL AND u.login NOT GLOB '${GUEST}' AND NOT ${IS_BOT}`;
