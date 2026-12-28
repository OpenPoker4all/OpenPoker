// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What an administrator promises to players, in the amounts control-issue.js limits. A promise counts on
 * the day it is made, at the most it can pay beyond what players put in themselves.
 */
import { usesFormatPlayWallet } from './play-wallet.js';

const CENTS_PER_CHIP = 100;
const CLOSED = new Set(['completed', 'cancelled']);
/** A running event is played out and paid even when it is disabled meanwhile. */
const isOpen = (event) => Boolean(event) && (event.status === 'running' || (Boolean(event.enabled) && !CLOSED.has(event.status)));

/** Free-play formats price in whole chips, other events in hundredths. */
const inCents = (event, amount) => amount * (usesFormatPlayWallet(event) ? CENTS_PER_CHIP : 1);

/**
 * What the event pays whatever is collected: its guarantee, or the pool of its counted entrants at its
 * price (the buy-in and the fee both go to the pool). Saving a count or a new price collects nothing.
 */
const promisedByEvent = (event) => (isOpen(event)
  ? [Number(event.gtd) || 0, (Number(event.entrants) || 0) * ((Number(event.buyin) || 0) + (Number(event.fee) || 0))].map((amount) => inCents(event, amount)) : [0, 0]);

/**
 * What this save adds at most. `before` is the saved event, if there is one; reopening a finished event
 * promises it again. The two amounts are compared apart, so a pool never hides a higher guarantee.
 */
export function eventPromise(before, after) {
  const old = promisedByEvent(before);
  return [{ currency: 'USD', amount: Math.max(0, ...promisedByEvent(after).map((amount, i) => amount - old[i])) }];
}

/** People signed in now: each of them can claim a mission. */
export const claimants = (db) => Math.max(1, Number(db.prepare("SELECT COUNT(DISTINCT user_id) AS n FROM sessions WHERE julianday(expires_at) > julianday('now')").get().n));

/** A mission that is off cannot be claimed, so it promises nothing. */
const rewardOf = (mission) => (!mission?.active ? { currency: 'USD', amount: 0 }
  : mission.reward_kind === 'PLAY' ? { currency: 'USD', amount: mission.reward * CENTS_PER_CHIP }
    : { currency: mission.reward_kind, amount: mission.reward });

/** The reward this save adds, once for everyone who can claim it. */
export function missionPromise(db, before, after) {
  const old = rewardOf(before), next = rewardOf(after);
  const added = next.amount - (old.currency === next.currency ? old.amount : 0);
  return [{ currency: next.currency, amount: Math.max(0, added) * claimants(db) }];
}

const SIGN_UP_DAYS = 30;
/** Accounts that were paid the welcome money in the last month: how many a raise is likely to reach. */
const recentSignUps = (db) => Math.max(1, Number(db.prepare(`SELECT COUNT(*) AS n FROM bonus_claims c JOIN users u ON u.id = c.user_id
  WHERE c.claim_key = 'welcome' AND u.created_at >= datetime('now', ?)`).get(`-${SIGN_UP_DAYS} days`).n));

/** A new account gets the starting balance and the welcome bonus in one payment, so their total is what counts. */
export function signUpPromise(db, before, after) {
  const paid = ({ default_balance: start, welcome_bonus: bonus }) => (Number(start) || 0) + (Number(bonus) || 0);
  const added = Math.max(0, paid(after) - paid(before));
  return [{ currency: 'USD', amount: added && added * recentSignUps(db) }];
}
