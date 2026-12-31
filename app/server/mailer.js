// SPDX-License-Identifier: AGPL-3.0-only
// Sends one plain message through Resend's web API. The host's provider blocks the usual mail ports, and one
// request needs no mail library. Without a key, a sender and a safe address for links, sending is off.
const DEFAULT_API = 'https://api.resend.com/emails';
const TIMEOUT_MS = 10_000;
const DAY_MS = 24 * 60 * 60_000;
/** Below the 100 a day of a free account, so an attack cannot use up what the service allows. */
const DEFAULT_DAILY_LIMIT = 90;
/** Confirmations go to any address somebody types, so they may use only this part of the day's messages. */
const CONFIRMATION_SHARE = 0.4;
const LOOPBACK = new Set(['127.0.0.1', 'localhost']);

/** The site's own address for links in mail. Never taken from a request, which could name another site. */
function linkOriginFrom(value) {
  try {
    const url = new URL(value);
    const safe = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
    return safe && url.origin === value.replace(/\/$/, '') ? url.origin : null;
  } catch { return null; }
}

export function createMailer({ env = process.env, fetch: request = fetch, log = console.error, now = Date.now } = {}) {
  const key = env.RESEND_API_KEY || '', from = env.OPENPLAYERS_MAIL_FROM || '';
  const linkOrigin = linkOriginFrom(env.OPENPLAYERS_LINK_ORIGIN || '');
  const limit = Number(env.OPENPLAYERS_MAIL_DAILY_LIMIT) || DEFAULT_DAILY_LIMIT;
  const enabled = !!(key && from && linkOrigin);
  if (key && !enabled) log('mail is off: OPENPLAYERS_MAIL_FROM or OPENPLAYERS_LINK_ORIGIN is missing or not a plain https address');
  let sent = [];

  function hasRoom({ isConfirmation = false } = {}) {
    sent = sent.filter(({ at }) => now() - at < DAY_MS);
    if (sent.length >= limit) return false;
    return !isConfirmation || sent.filter((one) => one.isConfirmation).length < Math.floor(limit * CONFIRMATION_SHARE);
  }

  /** True when the service accepted the message. Never logs who it was for or what it said. */
  async function send({ to, subject, text, isConfirmation = false }) {
    if (!enabled) return false;
    if (!hasRoom({ isConfirmation })) { log(`mail not sent: today's limit for ${isConfirmation ? 'confirmations' : 'all mail'} is reached`); return false; }
    sent = [...sent, { at: now(), isConfirmation }];
    try {
      const res = await request(env.RESEND_API_URL || DEFAULT_API, {
        method: 'POST', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ from, to: [to], subject, text }),
      });
      if (!res.ok) log(`mail not sent: the service answered ${res.status}`);
      return res.ok;
    } catch (error) {
      log(`mail not sent: ${error.name}`);
      return false;
    }
  }
  return { enabled, linkOrigin, hasRoom, send };
}
