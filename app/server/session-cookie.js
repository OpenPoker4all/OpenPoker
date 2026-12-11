// SPDX-License-Identifier: AGPL-3.0-only
import net from 'node:net';
import { DEFAULT_TENANT_DOMAIN } from './tenant-subdomains.js';

export const SESSION_COOKIE = 'op_session';
export const STAGING_SESSION_COOKIE = 'op_staging_session';
export const DEFAULT_SESSION_MAX_AGE_SEC = 30 * 24 * 60 * 60;

const SAFE_TOKEN_RE = /^[A-Za-z0-9._~+/=-]{1,512}$/;

function normalizeHost(rawHost) {
  const value = String(rawHost || '').split(',')[0].trim().toLowerCase();
  if (!value) return '';
  if (value.startsWith('[')) {
    const end = value.indexOf(']');
    return end === -1 ? value : value.slice(0, end + 1);
  }
  return value.replace(/:\d+$/, '');
}

function normalizeBaseDomain(baseDomain = DEFAULT_TENANT_DOMAIN) {
  return String(baseDomain || DEFAULT_TENANT_DOMAIN).trim().toLowerCase().replace(/^\.+/, '');
}

export function isStagingHost(rawHost, baseDomain = DEFAULT_TENANT_DOMAIN) {
  const host = normalizeHost(rawHost);
  const domain = normalizeBaseDomain(baseDomain);
  if (!host || !domain) return false;
  return host === `staging.${domain}` || host.endsWith(`.staging.${domain}`);
}

export function sessionCookieName(rawHost, baseDomain = DEFAULT_TENANT_DOMAIN) {
  return isStagingHost(rawHost, baseDomain) ? STAGING_SESSION_COOKIE : SESSION_COOKIE;
}

/**
 * Parse a Cookie request header into a plain key -> decoded value map.
 */
export function parseCookies(rawHeader) {
  const out = Object.create(null);
  const header = String(rawHeader || '');
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const key = part.slice(0, eq).trim();
    if (!key || key in out) continue;
    let val = part.slice(eq + 1).trim();
    if (val.startsWith('"') && val.endsWith('"') && val.length >= 2) {
      val = val.slice(1, -1);
    }
    try {
      val = decodeURIComponent(val);
    } catch {
      /* keep raw cookie value if percent-encoding is malformed */
    }
    out[key] = val;
  }
  return out;
}

/**
 * Extract a validated session token from the environment-appropriate HttpOnly session cookie.
 */
export function cookieTokenFrom(req, nameOrOpts = undefined) {
  const opts = typeof nameOrOpts === 'string' ? { name: nameOrOpts } : (nameOrOpts || {});
  const name = opts.name || sessionCookieName(req?.headers?.host, opts.baseDomain);
  const raw = parseCookies(req?.headers?.cookie)?.[name];
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  return SAFE_TOKEN_RE.test(trimmed) ? trimmed : null;
}

/**
 * Resolve a request's bearer or cookie session token. Explicit `Authorization: Bearer`
 * always wins over the cookie, and privileged admin routes can set `allowCookie: false`.
 */
export function tokenFrom(req, { allowCookie = true, baseDomain = DEFAULT_TENANT_DOMAIN } = {}) {
  const auth = req?.headers?.authorization;
  if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
    const bearer = auth.slice(7).trim();
    if (bearer && bearer !== 'null' && bearer !== 'undefined') return bearer;
  }
  if (!allowCookie) return null;
  return cookieTokenFrom(req, { baseDomain });
}

export function isHttpsRequest(req) {
  if (req?.socket?.encrypted) return true;
  const proto = String(req?.headers?.['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return proto === 'https';
}

/**
 * Return the shared parent cookie domain (e.g. `.openplayers.live`) for apex + wildcard
 * production hosts, while isolating `staging.*`, `localhost`, and literal IP hosts.
 */
export function sessionCookieDomain(rawHost, baseDomain = DEFAULT_TENANT_DOMAIN) {
  const host = normalizeHost(rawHost);
  const domain = normalizeBaseDomain(baseDomain);
  if (!host || !domain) return null;
  if (host === 'localhost' || host.endsWith('.localhost') || host.startsWith('[') || net.isIP(host)) {
    return null;
  }
  if (isStagingHost(host, domain)) {
    return null;
  }
  if (host === domain || host.endsWith(`.${domain}`)) {
    return `.${domain}`;
  }
  return null;
}

export function buildSessionCookie(
  token,
  req,
  { baseDomain = DEFAULT_TENANT_DOMAIN, maxAgeSec = DEFAULT_SESSION_MAX_AGE_SEC } = {},
) {
  const name = sessionCookieName(req?.headers?.host, baseDomain);
  const domain = sessionCookieDomain(req?.headers?.host, baseDomain);
  const secure = isHttpsRequest(req) || Boolean(domain);
  const ttl = Math.max(1, Math.trunc(Number(maxAgeSec) || DEFAULT_SESSION_MAX_AGE_SEC));
  const parts = [
    `${name}=${encodeURIComponent(String(token))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${ttl}`,
  ];
  if (domain) parts.push(`Domain=${domain}`);
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function buildClearSessionCookies(req, { baseDomain = DEFAULT_TENANT_DOMAIN } = {}) {
  const name = sessionCookieName(req?.headers?.host, baseDomain);
  const domain = sessionCookieDomain(req?.headers?.host, baseDomain);
  const secure = isHttpsRequest(req) || Boolean(domain);
  const baseParts = [
    `${name}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (secure) baseParts.push('Secure');
  const cookies = [baseParts.join('; ')];
  if (domain) {
    cookies.push([...baseParts, `Domain=${domain}`].join('; '));
  }
  return cookies;
}

export function appendSetCookieHeader(res, values) {
  const list = Array.isArray(values) ? values.filter(Boolean) : [values].filter(Boolean);
  if (!list.length) return;
  const existing = res.getHeader('Set-Cookie');
  const prev = Array.isArray(existing) ? existing : existing ? [String(existing)] : [];
  res.setHeader('Set-Cookie', [...prev, ...list]);
}
