// SPDX-License-Identifier: AGPL-3.0-only
// Sign-up asks for one name. The server keeps two: the account ID (3-24 plain characters) and the
// nickname shown at the tables. Players can sign in with either. Free of React so Node can test it.

export const MIN_PASSWORD_LENGTH = 6;
const NICK = /^[A-Za-z0-9_.\- ]{3,20}$/;

/** The account ID and nickname for the typed name, or null when it breaks the rule shown under the field. */
export function signupNames(typed: string): { login: string; nick: string } | null {
  const nick = typed.trim().replace(/\s+/g, ' ');
  return NICK.test(nick) ? { login: nick.replaceAll(' ', '_'), nick } : null;
}
