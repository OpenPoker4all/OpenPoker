// SPDX-License-Identifier: AGPL-3.0-only
// Gamingo OpenAPI 1.54.0 and /docs signing guide, checked 2026-12-11.
// Sandbox-only client. It exposes no real-money/transfer/wallet operation.
import { createHash, createHmac, randomBytes } from 'node:crypto';

const ORIGIN = 'https://rgs.gamingo.partners';
const GAMES_ORIGIN = 'https://games.gamingo.partners';

/**
 * Whether a page at `origin` may frame a session whose allowed embedding origins are `allowed`.
 * Gamingo lists exact https origins and `https://*.example.com` (every subdomain, not the apex).
 */
export function gamingoOriginAllowed(allowed, origin) {
  let page;
  try { page = new URL(String(origin)); } catch { return false; }
  if (page.protocol !== 'https:' || page.origin !== String(origin)) return false;
  return (Array.isArray(allowed) ? allowed : []).some(entry => {
    if (typeof entry !== 'string') return false;
    if (entry === page.origin) return true;
    const wildcard = /^https:\/\/\*\.([a-z0-9.-]+)$/.exec(entry);
    return !!wildcard && !page.port && page.hostname.endsWith('.' + wildcard[1]);
  });
}

/**
 * Build in-app HTTPS lobby and cashier return URLs for a browser page origin.
 */
export function gamingoReturnUrls(origin) {
  let page;
  try { page = new URL(String(origin)); } catch { return {}; }
  if (page.protocol !== 'https:' || page.origin !== String(origin) || page.username || page.password) return {};
  return {
    lobbyUrl: `${page.origin}/api/marketplace/gamingo/return?to=casino`,
    cashierUrl: `${page.origin}/api/marketplace/gamingo/return?to=cashier`,
  };
}
function httpsReturnUrl(value) {
  if (typeof value !== 'string' || value.length > 256) fail('Invalid Gamingo return URL.', 400, 'gamingo_invalid');
  let parsed;
  try { parsed = new URL(value); } catch { fail('Invalid Gamingo return URL.', 400, 'gamingo_invalid'); }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) fail('Invalid Gamingo return URL.', 400, 'gamingo_invalid');
  return parsed.href;
}
function fail(message, status = 503, code = 'gamingo_provider_unavailable') {
  throw Object.assign(new Error(message), { status, code });
}
function text(value, pattern, label) {
  if (typeof value !== 'string' || !pattern.test(value)) fail(`Invalid Gamingo ${label}.`, 400, 'gamingo_invalid');
  return value;
}
const id = value => text(value, /^[A-Za-z0-9._:@-]{1,64}$/, 'identifier');

export function gamingoSignature({ secret, method, path, timestamp, nonce, body = '' }) {
  if (typeof secret !== 'string' || !secret || secret.length > 4096 || typeof body !== 'string'
    || Buffer.byteLength(body) > 65536 || !['GET', 'POST'].includes(method)
    || typeof path !== 'string' || !/^\/b2b\/v1\/[A-Za-z0-9/?=&%_.-]+$/.test(path)
    || !/^[0-9]{1,13}$/.test(String(timestamp)) || !/^[A-Za-z0-9_-]{16,64}$/.test(nonce)) {
    fail('Invalid Gamingo signing input.', 400, 'gamingo_invalid');
  }
  const digest = createHash('sha256').update(body).digest('hex');
  const key = createHash('sha256').update(secret).digest();
  return createHmac('sha256', key).update(['RGS-HMAC-SHA256', method, path, String(timestamp), nonce, digest].join('\n')).digest('hex');
}

function createGamingoProvider({ operatorId, keyId, secret, aggregatorId,
  fetchImpl = fetch, now = Date.now, nonce = () => randomBytes(24).toString('hex') }) {
  operatorId = id(operatorId);
  keyId = text(keyId, /^(key|agk)_[a-f0-9]{16}$/, 'key ID');
  if (aggregatorId != null) aggregatorId = id(aggregatorId);
  if (keyId.startsWith('agk_') !== (aggregatorId != null)) fail('Aggregator credentials must name their aggregator.', 400, 'gamingo_invalid');
  if (typeof secret !== 'string' || !secret || secret.length > 4096) fail('Gamingo server-side secret required.', 400, 'gamingo_invalid');

  async function request(path, payload) {
    const method = payload ? 'POST' : 'GET', body = payload ? JSON.stringify(payload) : '';
    const timestamp = String(Math.floor(now() / 1000)), requestNonce = nonce();
    const signature = gamingoSignature({ secret, method, path, timestamp, nonce: requestNonce, body });
    let response, data;
    try {
      response = await fetchImpl(ORIGIN + path, { method, redirect: 'error', signal: AbortSignal.timeout(10000),
        body: payload ? body : undefined,
        headers: { ...(payload ? { 'Content-Type': 'application/json' } : {}), 'X-Operator-Id': operatorId, 'X-Key-Id': keyId, 'X-Timestamp': timestamp,
          'X-Nonce': requestNonce, 'X-Signature': signature,
          ...(aggregatorId == null ? {} : { 'X-Aggregator-Id': aggregatorId }),
        },
      });
      // Never include a provider response, request headers or launch token in errors.
      if (!response.ok) fail('Gamingo refused the sandbox request. Check credentials, IP permissions and scopes.');
      data = await response.json();
    } catch { fail('Gamingo sandbox request failed. No OpenPoker balance was changed.'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) fail('Invalid Gamingo sandbox response.');
    return data;
  }

  async function games(jurisdiction) {
    const filter = jurisdiction == null ? '' : '?jurisdiction=' + text(jurisdiction, /^[a-z0-9_-]{1,32}$/, 'jurisdiction');
    const result = await request('/b2b/v1/games' + filter);
    // Never launch with production keys merely because the caller requested a preview.
    if (result.sandbox !== true || result.test_operator !== true || !Array.isArray(result.games)) {
      fail('A verified Gamingo sandbox test operator is required.', 409, 'gamingo_sandbox_required');
    }
    return result;
  }

  async function play(gameId, playerId, jurisdiction, options = {}) {
    id(gameId); id(playerId);
    if (!jurisdiction) fail('Sandbox jurisdiction required.');
    const lobbyUrl = options?.lobbyUrl != null ? httpsReturnUrl(options.lobbyUrl) : undefined;
    const cashierUrl = options?.cashierUrl != null ? httpsReturnUrl(options.cashierUrl) : undefined;
    const list = await games(jurisdiction);
    if (!list.games.some(g => g.game_id === gameId && g.enabled === true && g.maintenance === false)) fail('Game unavailable.', 404);
    const session = await request('/b2b/v1/sessions', {
      player_id: playerId,
      game_id: gameId,
      jurisdiction,
      mode: 'fun',
      currency: 'G',
      ...(lobbyUrl ? { lobby_url: lobbyUrl } : {}),
      ...(cashierUrl ? { cashier_url: cashierUrl } : {}),
    });
    let url, launch;
    try { url = new URL(session.embed_url); launch = new URL(session.launch_url); } catch { fail('Invalid sandbox launch response.'); }
    if (session.mode !== 'fun' || session.currency !== 'G' || url.origin !== ORIGIN || url.username || url.password
        || url.pathname !== '/embed/v1/play' || !url.searchParams.get('launch')) fail('Invalid sandbox launch response.');
    // The same single-use launch as a top-level page. Gamingo serves it whatever site sent the
    // player, so it still works when this site is not an allowed embedding origin.
    if (launch.origin !== GAMES_ORIGIN || launch.username || launch.password
        || !launch.pathname.startsWith('/play/') || !launch.searchParams.get('launch')) fail('Invalid sandbox launch response.');
    const embedOrigins = session.embedding?.embeddable === true && Array.isArray(session.embedding.allowed_origins)
      ? session.embedding.allowed_origins.filter(origin => typeof origin === 'string').slice(0, 20) : [];
    return { embedUrl: url.href, launchUrl: launch.href, embedOrigins };
  }

  return { games, play };
}

export function createGamingoFunProvider(config) {
  return createGamingoProvider(config);
}

export function createGamingoSandboxProvider(config) { return { games: createGamingoProvider(config).games }; }
