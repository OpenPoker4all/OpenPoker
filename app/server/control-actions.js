// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Which admin requests need a password entered in the last few minutes.
 *
 * Every admin write needs one unless it is listed here as routine, so an action added later is
 * protected until someone decides otherwise. Reads are free, except those that take whole tables away.
 */

const BULK_READS = [/^\/api\/admin\/backup$/, /^\/api\/admin\/backups\/[^/]+$/, /^\/api\/admin\/export(\/|$)/];

const ROUTINE = [
  /^\/api\/admin\/users\/\d+\/message$/,
  /^\/api\/admin\/users\/\d+\/tickets$/, // Granting only; what a ticket is worth is limited by control-issue.js.
  /^\/api\/admin\/jackpot$/, // Also limited there.
  /^\/api\/admin\/backups$/, // Taking a snapshot removes nothing a person made.
  /^\/api\/admin\/host\/(backup|restore-test|cancel)$/, // None of these changes the running site.
  /^\/api\/admin\/banners$/,
  /^\/api\/admin\/campaigns(\/preview|\/[^/]+\/(stop|seen))?$/, // Drafts and texts pay nothing; starting one or raising its budget needs the password.
  /^\/api\/admin\/messages(\/preview|\/\d+\/stop)?$/, // Drafts, and stopping; sending needs the password.
  /^\/api\/admin\/approvals(\/\d+\/refuse)?$/, // Asking for one, and saying no.
  /^\/api\/admin\/closes\/\d+\/explain$/,
  /^\/api\/admin\/staff\/\d+\/review$/, // Keeps what is there; taking a role away has its own request.
  /^\/api\/admin\/fair-play\/(scan|signals\/\d+\/clear|cases(\/\d+\/(items|close|reopen))?)$/, // Notes and decisions; what is done to a player has its own request.
  /^\/api\/admin\/brand(\/[^/]+)?$/,
  /^\/api\/admin\/chat(\/\d+\/delete)?$/,
  /^\/api\/admin\/live\/[^/]+\/(kick|announce|close)$/,
  /^\/api\/admin\/reports\/\d+$/,
  /^\/api\/admin\/support\/\d+$/,
  /^\/api\/admin\/tables(\/duplicate)?$/,
  /^\/api\/admin\/tournaments\/snapshot-all$/,
  /^\/api\/admin\/tournaments\/[^/]+\/(snapshot|level|pause|resume|announce|unregister)$/,
  /^\/api\/admin\/waitlists\/clear$/,
  /^\/api\/admin\/casino\/slot-plugins\/[^/]+\/verify-rtp$/,
  /^\/api\/admin\/nervixpay\/(health|reconcile)$/,
];

const USER_ROUTE = /^\/api\/admin\/users\/(\d+)$/;
const TICKETS_ROUTE = /^\/api\/admin\/users\/\d+\/tickets$/;
/** Large credits and wallet edits are limited by control-issue.js, which knows the amount. */
const ROUTINE_USER_ACTIONS = new Set(['credit', 'set', 'mute', 'unmute', 'ban', 'unban', 'warn', 'kick_tables', 'revoke_sessions']);

/**
 * @param {(userId: number) => boolean} [isColleague] whether this account is an administrator or staff:
 *   nothing is routine there, or one open session could lock everyone else out.
 */
export function needsConfirmedLogin(method, pathname, body, isColleague = () => false) {
  if (method === 'GET' || method === 'HEAD') return BULK_READS.some((pattern) => pattern.test(pathname));
  const user = USER_ROUTE.exec(pathname);
  if (user) return !ROUTINE_USER_ACTIONS.has(body?.action) || isColleague(Number(user[1]));
  if (TICKETS_ROUTE.test(pathname) && body?.action !== 'grant') return true;
  const isRemoval = method === 'DELETE' || Boolean(body?.delete);
  if (isRemoval && !/^\/api\/admin\/brand\//.test(pathname)) return true;
  return !ROUTINE.some((pattern) => pattern.test(pathname));
}
