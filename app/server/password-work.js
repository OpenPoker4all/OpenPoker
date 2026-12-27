// SPDX-License-Identifier: AGPL-3.0-only
// Password hashing for requests. One hash takes tens of milliseconds, so it runs off the main thread:
// on it, every table waits for each sign-up and sign-in.
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptOffThread = promisify(scrypt);
const KEY_BYTES = 32;
/** Requests that may wait for their turn; past this the server says it is busy instead of keeping people waiting. */
const MAX_WAITING = 200;
/** Of those, how many may come from one network, so nobody can take every place. */
const MAX_WAITING_PER_CLIENT = 10;
const BUSY = 'Sign-in is busy right now. Try again in a moment.';

/** The same `salt:hash` text as hashPassword in db.js. */
export async function hashPasswordAsync(password) {
  const salt = randomBytes(16).toString('hex');
  return `${salt}:${(await scryptOffThread(password, salt, KEY_BYTES)).toString('hex')}`;
}

export async function checkPasswordAsync(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const expected = Buffer.from(hash, 'hex');
  const actual = await scryptOffThread(String(password), salt, KEY_BYTES);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/**
 * One turn at a time, in order, for sign-in, sign-up and every password check or change. A turn sees every failed
 * attempt and every new password of the turns before it, so requests sent together cannot slip past an
 * attempt limit or use one recovery code twice. What other requests change (a ban, a revoked session)
 * must be read again after each hash.
 */
export function createPasswordTurns({ maxWaiting = MAX_WAITING, maxPerClient = MAX_WAITING_PER_CLIENT } = {}) {
  let last = Promise.resolve();
  let waiting = 0;
  const byClient = new Map();
  return async function takeTurn(work, clientKey = null) {
    const own = byClient.get(clientKey) ?? 0;
    if (waiting >= maxWaiting || (clientKey && own >= maxPerClient)) throw Object.assign(new Error(BUSY), { status: 503 });
    waiting += 1;
    if (clientKey) byClient.set(clientKey, own + 1);
    const turn = last.then(work);
    last = turn.catch(() => {}); // The caller handles a failed turn; the next one still runs.
    try { return await turn; } finally {
      waiting -= 1;
      const left = (byClient.get(clientKey) ?? 0) - 1;
      if (left > 0) byClient.set(clientKey, left); else byClient.delete(clientKey);
    }
  };
}
