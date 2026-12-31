// SPDX-License-Identifier: AGPL-3.0-only
// How much one client may ask for. The figures are far above ordinary play; they stop floods and guessing.
import net from 'node:net';

const MINUTE = 60_000;
export const LIMITS = Object.freeze({
  loginPerClient: { limit: 10, windowMs: 10 * MINUTE },
  // A second ceiling for one account from everywhere, high enough that one network cannot reach it alone.
  loginPerAccount: { limit: 100, windowMs: 10 * MINUTE },
  passwordCheck: { limit: 5, windowMs: 15 * MINUTE },
  // Each may send mail, which costs money and reaches people outside the site.
  emailResetPerClient: { limit: 10, windowMs: 60 * MINUTE },
  // As long as a link lives, so using up the allowance leaves a working link in the inbox.
  emailResetPerAccount: { limit: 3, windowMs: 30 * MINUTE },
  emailConfirmPerClient: { limit: 10, windowMs: 24 * 60 * MINUTE },
  emailConfirmPerAccount: { limit: 5, windowMs: 24 * 60 * MINUTE },
  emailConfirmPerAddress: { limit: 3, windowMs: 60 * MINUTE },
  directMessage: { limit: 20, windowMs: MINUTE },
  report: { limit: 10, windowMs: 60 * MINUTE },
  profile: { limit: 60, windowMs: MINUTE },
  friendRequest: { limit: 20, windowMs: MINUTE },
});

// Homes, clubs and mobile carriers put many players behind one address.
export const SOCKETS_PER_NETWORK = 100;
// Every open tab holds one notification stream.
export const STREAMS_PER_USER = 10;
export const STREAMS_PER_NETWORK = 300;
// Requests in one window. An open page sends a few a second at most; the rest is room for page loads.
export const REQUESTS_PER_CLIENT = 300, REQUESTS_PER_NETWORK = 1500;
const BUDGET_WINDOW_MS = 10_000;
const MESSAGES = 100, MESSAGES_BEFORE_CLOSE = 300;
// Joining sends the whole table to everyone at it.
const JOINS = 20;

/** The part of an address one client controls: a full IPv4 address, or the /64 network of an IPv6 one. */
export function clientNetwork(ip) {
  if (net.isIP(ip) !== 6) return ip;
  const [head, tail] = ip.split('::');
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const words = ip.includes('::') ? [...left, ...Array(8 - left.length - right.length).fill('0'), ...right] : left;
  return `${words.slice(0, 4).map((word) => parseInt(word, 16).toString(16)).join(':')}::/64`;
}

/** One socket's messages in the current window: 'ok', 'warn' (tell it once), 'drop' or 'close'. */
export function createMessageBudget({ now = Date.now } = {}) {
  let start = now(), all = 0, joins = 0;
  return {
    spend(type) {
      if (now() - start >= BUDGET_WINDOW_MS) { start = now(); all = 0; joins = 0; }
      all++;
      if (all > MESSAGES_BEFORE_CLOSE) return 'close';
      if (all > MESSAGES) return all === MESSAGES + 1 ? 'warn' : 'drop';
      if (type !== 'join_table') return 'ok';
      joins++;
      if (joins <= JOINS) return 'ok';
      return joins === JOINS + 1 ? 'warn' : 'drop';
    },
  };
}

/**
 * Counts API requests in one shared window. A signed-in player has an allowance of their own, so a busy
 * network cannot use it up; everyone else shares their network's. The network as a whole has a ceiling too.
 */
export function createRequestBudget({ perClient = REQUESTS_PER_CLIENT, perNetwork = REQUESTS_PER_NETWORK, now = Date.now } = {}) {
  let start = now();
  const counts = new Map();
  const count = (key) => { const n = (counts.get(key) || 0) + 1; counts.set(key, n); return n; };
  return {
    /** Seconds to wait, or 0 when the request may go on. `userIdOf` runs only while the network is within its ceiling. */
    spend(network, userIdOf) {
      if (now() - start >= BUDGET_WINDOW_MS) { start = now(); counts.clear(); }
      const wait = () => Math.max(1, Math.ceil((start + BUDGET_WINDOW_MS - now()) / 1000));
      if (count(`network:${network}`) > perNetwork) return wait();
      const userId = userIdOf();
      return count(userId ? `user:${userId}` : `visitor:${network}`) > perClient ? wait() : 0;
    },
  };
}

/** Counts open connections for each network. */
export function createSocketCounter(limit = SOCKETS_PER_NETWORK) {
  const counts = new Map();
  return {
    full: (key) => (counts.get(key) || 0) >= limit,
    opened: (key) => { counts.set(key, (counts.get(key) || 0) + 1); },
    closed: (key) => { const left = (counts.get(key) || 0) - 1; if (left > 0) counts.set(key, left); else counts.delete(key); },
  };
}
