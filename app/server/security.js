// Request-level protections for the local HTTP/WebSocket server.
import path from 'node:path';

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]']);

function hostnameOf(hostHeader) {
  const host = String(hostHeader || '').trim().toLowerCase();
  if (!host) return '';
  if (host.startsWith('[')) return host.slice(0, host.indexOf(']') + 1);
  return host.split(':')[0];
}

/**
 * The server only listens on loopback, but a malicious web page can still reach it through
 * DNS rebinding. Rejecting foreign Host headers closes that door.
 * @param {string | undefined} hostHeader
 * @returns {boolean}
 */
export function isLocalHost(hostHeader) {
  return LOCAL_HOSTNAMES.has(hostnameOf(hostHeader));
}

/**
 * Browsers always send Origin on WebSocket upgrades; native clients send none.
 * @param {string | undefined} origin
 * @returns {boolean}
 */
export function isLocalOrigin(origin) {
  if (!origin) return true;
  try {
    return LOCAL_HOSTNAMES.has(new URL(origin).hostname.toLowerCase()) || new URL(origin).hostname === '::1';
  } catch {
    return false;
  }
}

/**
 * Resolve a URL path inside `base`, or return null when it escapes (including `base-sibling` prefixes).
 * @param {string} base
 * @param {string} rawRelative still percent-encoded
 * @returns {string | null}
 */
export function resolveInside(base, rawRelative) {
  let relative;
  try { relative = decodeURIComponent(rawRelative); } catch { return null; }
  if (relative.includes('\0')) return null;
  const candidate = path.resolve(base, '.' + path.sep + relative);
  if (candidate !== base && !candidate.startsWith(base + path.sep)) return null;
  return candidate;
}

export const SECURITY_HEADERS = Object.freeze({
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
});

export const HTML_CSP = [
  "default-src 'self'",
  "frame-src 'self' https://nervixpay.live https://rgs.gamingo.partners https://games.gamingo.partners",
  // Ruffle compiles its self-hosted WebAssembly; no eval or remote script is allowed.
  "script-src 'self' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "font-src 'self' data:",
  process.env.NODE_ENV === 'production' ? "connect-src 'self'" : "connect-src 'self' ws://127.0.0.1:* ws://localhost:*",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join('; ');

const EMBED_ORIGIN = /^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+(:\d{1,5})?$/;

/**
 * The one website that may show the hub's pages inside its own (GGPOKER_EMBED_ORIGIN), or null.
 * Exactly one https origin: a path, a wildcard or a second value stops the server from starting.
 * @param {string | undefined} raw
 * @returns {string | null}
 */
export function readEmbedOrigin(raw) {
  const value = String(raw || '').trim();
  if (!value) return null;
  if (!EMBED_ORIGIN.test(value)) throw new Error('GGPOKER_EMBED_ORIGIN must be one https origin without a path, such as https://world.example.org');
  return value;
}

/**
 * The embed origin for a page asked for at `host`, or null. Only the public address may be framed:
 * never the operator address, a club's or creator's own address, or any other name the server answers to.
 * @param {string | undefined} host
 * @param {string | undefined} publicOrigin GGPOKER_PUBLIC_ORIGIN
 * @param {string | null} embedOrigin
 */
export function embedOriginFor(host, publicOrigin, embedOrigin) {
  if (!embedOrigin || !URL.canParse(publicOrigin || '')) return null;
  return String(host || '').toLowerCase() === new URL(publicOrigin).host ? embedOrigin : null;
}

/**
 * Headers of an HTML page. With an embed origin only that website may frame it; x-frame-options
 * cannot name a website, so it is left out and frame-ancestors decides. That website can steer a
 * visitor's clicks, so the client offers guest play only inside a frame (src/lib/framed.ts), and the
 * session cookie stays SameSite=Lax, which keeps the player's own sign-in out of it.
 * @param {string | null} embedOrigin
 */
export function htmlSecurityHeaders(embedOrigin) {
  if (!embedOrigin) return { ...SECURITY_HEADERS, 'content-security-policy': HTML_CSP };
  const { 'x-frame-options': _denied, ...headers } = SECURITY_HEADERS;
  return { ...headers, 'content-security-policy': HTML_CSP.replace("frame-ancestors 'none'", `frame-ancestors ${embedOrigin}`) };
}

const SWEEP_INTERVAL_MS = 1000;

/**
 * Sliding-window attempt limiter keyed by an arbitrary string (login name, socket id…).
 * Once more than `maxKeys` keys are held, keys with no attempt inside the window are dropped,
 * so a flood of distinct keys (one per IP) cannot grow memory without bound.
 * @param {{ limit: number, windowMs: number, maxKeys?: number }} options
 */
export function createRateLimiter({ limit, windowMs, maxKeys = 10_000 }) {
  const attempts = new Map();
  let lastSweepAt = -Infinity;
  const recent = (key, now) => (attempts.get(key) || []).filter((t) => now - t < windowMs);
  // A full sweep at most once per second; if every key is still active, evict the oldest
  // (Map keeps insertion order) so the cap holds without an O(n) scan per new key.
  const makeRoom = (now) => {
    if (now - lastSweepAt >= SWEEP_INTERVAL_MS) {
      lastSweepAt = now;
      for (const key of [...attempts.keys()]) {
        if (recent(key, now).length === 0) attempts.delete(key);
      }
    }
    while (attempts.size >= maxKeys) attempts.delete(attempts.keys().next().value);
  };
  return {
    isBlocked(key, now = Date.now()) {
      return recent(key, now).length >= limit;
    },
    record(key, now = Date.now()) {
      if (!attempts.has(key) && attempts.size >= maxKeys) makeRoom(now);
      attempts.set(key, [...recent(key, now), now]);
    },
    reset(key) {
      attempts.delete(key);
    },
    size() {
      return attempts.size;
    },
  };
}
