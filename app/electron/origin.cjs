// Strict origin comparison and CSP builder for Electron navigation and popup guards.
const { URL: NodeURL } = require("node:url");

const GAMINGO_RGS_ORIGIN = "https://rgs.gamingo.partners";
const GAMINGO_GAMES_ORIGIN = "https://games.gamingo.partners";
const NERVIXPAY_ORIGIN = "https://nervixpay.live";

function parseHttpUrl(target) {
  try {
    const parsed = new NodeURL(String(target || ""));
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** True only when target parses as an http/https URL matching allowedUrl's exact origin. */
function isAllowedAppUrl(target, allowedUrl) {
  const a = parseHttpUrl(target);
  const b = parseHttpUrl(allowedUrl);
  return Boolean(a && b && a.origin === b.origin);
}

/** True for in-app iframes (the app itself, NervixPay checkout, and Gamingo game frames). */
function isAllowedFrameUrl(target, allowedUrl) {
  if (isAllowedAppUrl(target, allowedUrl)) return true;
  const parsed = parseHttpUrl(target);
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  if (parsed.origin === NERVIXPAY_ORIGIN) return true;
  if (parsed.origin === GAMINGO_RGS_ORIGIN && parsed.pathname === "/embed/v1/play") return true;
  if (parsed.origin === GAMINGO_GAMES_ORIGIN && parsed.pathname.startsWith("/play/")) return true;
  return false;
}

/** True only for a signed single-use Gamingo launch URL suitable for the in-app player window. */
function isAllowedGamingoLaunchUrl(target) {
  const parsed = parseHttpUrl(target);
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  if (!parsed.searchParams.get("launch")) return false;
  return (
    (parsed.origin === GAMINGO_RGS_ORIGIN && parsed.pathname === "/embed/v1/play") ||
    (parsed.origin === GAMINGO_GAMES_ORIGIN && parsed.pathname.startsWith("/play/"))
  );
}

/** True only for Gamingo gameplay URLs allowed inside the sandboxed in-app game window. */
function isAllowedGamingoRuntimeUrl(target) {
  const parsed = parseHttpUrl(target);
  if (!parsed || parsed.protocol !== "https:" || parsed.username || parsed.password) return false;
  return (
    (parsed.origin === GAMINGO_GAMES_ORIGIN && parsed.pathname.startsWith("/play/")) ||
    (parsed.origin === GAMINGO_RGS_ORIGIN && parsed.pathname === "/embed/v1/play")
  );
}

/** Extract an in-app route target ('/casino' or '/cashier') from a Gamingo return URL. */
function gamingoReturnTarget(target, appUrl) {
  const parsed = parseHttpUrl(target);
  if (!parsed) return null;
  let allowed = isAllowedAppUrl(target, appUrl);
  if (!allowed) {
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return null;
    const host = parsed.hostname.toLowerCase();
    allowed = host === "openplayers.live" || host.endsWith(".openplayers.live") || host === "dangg.live" || host === "www.dangg.live";
  }
  if (!allowed) return null;
  if (parsed.pathname === "/api/marketplace/gamingo/return") {
    return parsed.searchParams.get("to") === "cashier" ? "/cashier" : "/casino";
  }
  if (parsed.hash === "#/cashier" || parsed.pathname === "/cashier" || parsed.pathname.startsWith("/cashier/")) {
    return "/cashier";
  }
  return "/casino";
}

/** True for OpenPlayers/DanGG return URLs (lobby/cashier) so closing returns to the app window. */
function isGamingoReturnUrl(target, appUrl) {
  return Boolean(gamingoReturnTarget(target, appUrl));
}

/** True for any gamingo.partners host so Gamingo never opens in an external OS browser. */
function isGamingoDomain(target) {
  const parsed = parseHttpUrl(target);
  if (!parsed) return false;
  const host = parsed.hostname.toLowerCase();
  return host === "gamingo.partners" || host.endsWith(".gamingo.partners");
}

function buildAppCsp(appUrl, isRemote) {
  const target = new NodeURL(appUrl);
  const wsOrigin = `${target.protocol === "https:" ? "wss:" : "ws:"}//${target.host}`;
  const connect = ["'self'", target.origin, wsOrigin];
  if (!isRemote) {
    connect.push("http://127.0.0.1:*", "ws://127.0.0.1:*", "http://localhost:*", "ws://localhost:*");
  }
  return `default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; frame-src 'self' ${NERVIXPAY_ORIGIN} ${GAMINGO_RGS_ORIGIN} ${GAMINGO_GAMES_ORIGIN}; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; child-src 'self' blob:; connect-src ${connect.join(" ")}; font-src 'self' data:;`;
}

/** True only for the app's own framed Gamingo return endpoint. */
function isGamingoReturnEndpoint(target, appUrl) {
  if (!isAllowedAppUrl(target, appUrl)) return false;
  const parsed = parseHttpUrl(target);
  return Boolean(parsed && parsed.pathname === "/api/marketplace/gamingo/return");
}

/** True when responseHeaders carries the return endpoint's narrow hash-locked CSP. */
function hasGamingoReturnCsp(responseHeaders) {
  if (!responseHeaders || typeof responseHeaders !== "object") return false;
  let found = false;
  for (const [key, raw] of Object.entries(responseHeaders)) {
    if (key.toLowerCase() !== "content-security-policy") continue;
    const values = Array.isArray(raw) ? raw : [raw];
    for (const entry of values) {
      const policy = String(entry || "");
      if (
        !policy.includes("default-src 'none'") ||
        !/script-src 'sha256-[A-Za-z0-9+/=]+'/.test(policy) ||
        policy.includes("unsafe-inline") ||
        policy.includes("unsafe-eval") ||
        !policy.includes("base-uri 'none'") ||
        !policy.includes("form-action 'none'") ||
        !policy.includes("frame-ancestors 'self'")
      ) {
        return false;
      }
      found = true;
    }
  }
  return found;
}

/** Apply the strict app CSP only to responses from the app's own origin; keep iframe CSPs intact. */
function applyAppCspHeaders(responseHeaders, requestUrl, appUrl, csp, keepServerPolicy = false) {
  if (!isAllowedAppUrl(requestUrl, appUrl)) return responseHeaders;
  if (isGamingoReturnEndpoint(requestUrl, appUrl) && hasGamingoReturnCsp(responseHeaders)) {
    return responseHeaders;
  }
  if (keepServerPolicy && Object.keys(responseHeaders || {}).some((key) => key.toLowerCase() === "content-security-policy")) return responseHeaders;
  const next = { ...(responseHeaders || {}) };
  for (const key of Object.keys(next)) {
    if (key.toLowerCase() === "content-security-policy") delete next[key];
  }
  next["Content-Security-Policy"] = [csp];
  return next;
}

function guardRedirects(contents, appUrl) {
  contents.on('will-redirect', (event, url, _isInPlace, isMainFrame) => {
    const target = event && event.url ? event.url : url;
    const mainFrame = (!event || event.isMainFrame !== false) && isMainFrame !== false;
    const allowed = mainFrame ? isAllowedAppUrl(target, appUrl) : isAllowedFrameUrl(target, appUrl);
    if (!allowed) event.preventDefault();
  });
}

module.exports = {
  isAllowedAppUrl,
  isAllowedFrameUrl,
  isAllowedGamingoLaunchUrl,
  isAllowedGamingoRuntimeUrl,
  isGamingoReturnEndpoint,
  gamingoReturnTarget,
  isGamingoReturnUrl,
  isGamingoDomain,
  buildAppCsp,
  applyAppCspHeaders,
  guardRedirects,
};
