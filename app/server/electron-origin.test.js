import { EventEmitter } from "node:events";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { createGamingoRoutes } from "./gamingo-routes.js";

const require = createRequire(import.meta.url);
const {
  isAllowedAppUrl,
  isAllowedFrameUrl,
  isAllowedGamingoLaunchUrl,
  isAllowedGamingoRuntimeUrl,
  isGamingoReturnEndpoint,
  isGamingoReturnUrl,
  gamingoReturnTarget,
  isGamingoDomain,
  buildAppCsp,
  applyAppCspHeaders,
  guardRedirects,
} = require("../electron/origin.cjs");

test("Electron navigation guard enforces exact origin and blocks prefix spoofing", () => {
  assert.equal(isAllowedAppUrl("https://openplayers.live/", "https://openplayers.live"), true);
  assert.equal(isAllowedAppUrl("https://openplayers.live/#/table/holdem-1", "https://openplayers.live"), true);
  assert.equal(isAllowedAppUrl("http://127.0.0.1:5198/index.html", "http://127.0.0.1:5198"), true);

  // Prefix spoofing attacks that previously bypassed url.startsWith(URL)
  assert.equal(isAllowedAppUrl("https://openplayers.live.evil.com/", "https://openplayers.live"), false);
  assert.equal(isAllowedAppUrl("http://127.0.0.1:51980/", "http://127.0.0.1:5198"), false);
  assert.equal(isAllowedAppUrl("http://openplayers.live/", "https://openplayers.live"), false);
  assert.equal(isAllowedAppUrl("javascript:alert(1)", "https://openplayers.live"), false);
  assert.equal(isAllowedAppUrl("file:///etc/passwd", "http://127.0.0.1:5198"), false);
  assert.equal(isAllowedAppUrl("not-a-url", "https://openplayers.live"), false);
});

test("Electron CSP includes frame-src for Gamingo and NervixPay alongside hardening directives", () => {
  const csp = buildAppCsp("https://openplayers.live", true);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /frame-src 'self' https:\/\/nervixpay\.live https:\/\/rgs\.gamingo\.partners https:\/\/games\.gamingo\.partners;/);
  assert.doesNotMatch(csp, /127\.0\.0\.1/);
});

test("applyAppCspHeaders applies strict CSP only to the app origin and preserves third-party frame CSPs", () => {
  const csp = buildAppCsp("https://openplayers.live", true);
  const appHeaders = { "content-security-policy": ["default-src *"], "X-Test": ["1"] };
  const applied = applyAppCspHeaders(appHeaders, "https://openplayers.live/", "https://openplayers.live", csp);
  assert.deepEqual(applied["Content-Security-Policy"], [csp]);
  assert.equal(applied["content-security-policy"], undefined);
  assert.deepEqual(applied["X-Test"], ["1"]);

  const gamingoEmbedHeaders = { "Content-Security-Policy": ["frame-ancestors https://openplayers.live"] };
  assert.equal(
    applyAppCspHeaders(gamingoEmbedHeaders, "https://rgs.gamingo.partners/embed/v1/play?launch=x", "https://openplayers.live", csp),
    gamingoEmbedHeaders,
  );
  assert.equal(
    applyAppCspHeaders(gamingoEmbedHeaders, "https://games.gamingo.partners/play/neon-drift/?launch=x", "https://openplayers.live", csp),
    gamingoEmbedHeaders,
  );
});

test("Frontend TablePage key reset, stale WS guard, and WeakMap i18n tracking stay intact", () => {
  const appSrc = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
  const tableSrc = readFileSync(new URL("../src/pages/TablePage.tsx", import.meta.url), "utf8");
  const i18nSrc = readFileSync(new URL("../src/lib/i18n.tsx", import.meta.url), "utf8");
  assert.match(appSrc, /<div key=\{id\}[^>]*>\s*<TablePage tableId=\{id\} minimized=\{id !== current\}/);
  assert.match(tableSrc, /if \(wsRef\.current !== ws\) return;/);
  assert.match(i18nSrc, /new WeakMap<Text, string>\(\)/);
});

test("redirects stay on the configured desktop origin for main frame and approved frames for subframes", () => {
  const contents = new EventEmitter();
  guardRedirects(contents, "http://localhost:5198");
  for (const [url, shouldCancel] of [["http://localhost:5198/lobby", false], ["http://localhost:5199/", true]]) {
    let cancelled = false;
    contents.emit("will-redirect", { url, preventDefault() { cancelled = true; } });
    assert.equal(cancelled, shouldCancel);
  }
  for (const [url, shouldCancel] of [
    ["https://rgs.gamingo.partners/embed/v1/play?launch=tok", false],
    ["https://games.gamingo.partners/play/astro-orbit-2099/?launch=tok", false],
    ["https://nervixpay.live/checkout/123", false],
    ["https://rgs.gamingo.partners/docs", true],
    ["https://evil.example/", true],
  ]) {
    let cancelled = false;
    contents.emit("will-redirect", { url, isMainFrame: false, preventDefault() { cancelled = true; } });
    assert.equal(cancelled, shouldCancel, url);
  }
});

test("Electron Gamingo launch, runtime, frame, domain, and return URL guards stay scoped", () => {
  assert.equal(isAllowedGamingoLaunchUrl("https://games.gamingo.partners/play/neon-drift/?session=s1&launch=tok"), true);
  assert.equal(isAllowedGamingoLaunchUrl("https://rgs.gamingo.partners/embed/v1/play?launch=tok"), true);
  assert.equal(isAllowedGamingoLaunchUrl("https://games.gamingo.partners/play/neon-drift/"), false);
  assert.equal(isAllowedGamingoLaunchUrl("https://rgs.gamingo.partners/docs?launch=tok"), false);
  assert.equal(isAllowedGamingoLaunchUrl("https://evil.example/play/x?launch=tok"), false);

  assert.equal(isAllowedGamingoRuntimeUrl("https://games.gamingo.partners/play/neon-drift/?session=s1"), true);
  assert.equal(isAllowedGamingoRuntimeUrl("https://rgs.gamingo.partners/embed/v1/play?launch=tok"), true);
  assert.equal(isAllowedGamingoRuntimeUrl("https://rgs.gamingo.partners/docs"), false);
  assert.equal(isAllowedGamingoRuntimeUrl("https://rgs.gamingo.partners/console/"), false);

  assert.equal(isAllowedFrameUrl("https://games.gamingo.partners/play/neon-drift/", "https://openplayers.live"), true);
  assert.equal(isAllowedFrameUrl("https://rgs.gamingo.partners/docs", "https://openplayers.live"), false);

  assert.equal(isGamingoReturnUrl("https://openplayers.live/#/casino", "http://127.0.0.1:5198"), true);
  assert.equal(isGamingoReturnUrl("https://myclub.openplayers.live/#/cashier", "http://127.0.0.1:5198"), true);
  // The legacy host still counts as ours: older desktop apps load it directly.
  assert.equal(isGamingoReturnUrl("https://dangg.live/#/casino", "http://127.0.0.1:5198"), true);
  assert.equal(isGamingoReturnUrl("https://evil.example/#/casino", "http://127.0.0.1:5198"), false);
  assert.equal(gamingoReturnTarget("https://openplayers.live/api/marketplace/gamingo/return?to=casino", "http://127.0.0.1:5198"), "/casino");
  assert.equal(gamingoReturnTarget("https://openplayers.live/api/marketplace/gamingo/return?to=cashier", "http://127.0.0.1:5198"), "/cashier");
  assert.equal(gamingoReturnTarget("https://dangg.live/#/cashier", "http://127.0.0.1:5198"), "/cashier");
  assert.equal(gamingoReturnTarget("https://evil.example/api/marketplace/gamingo/return?to=cashier", "http://127.0.0.1:5198"), null);

  assert.equal(isGamingoDomain("https://games.gamingo.partners/play/x"), true);
  assert.equal(isGamingoDomain("https://gamingo.partners/"), true);
  assert.equal(isGamingoDomain("https://openplayers.live/"), false);
});

test("applyAppCspHeaders preserves the narrow CSP on the Gamingo return endpoint and overrides all other app responses", async () => {
  const csp = buildAppCsp("https://openplayers.live", true);
  const handler = createGamingoRoutes({ requireUser: () => null, json: () => {} });
  let status;
  let routeHeaders;
  await handler(
    { method: "GET", headers: {} },
    { writeHead(s, h) { status = s; routeHeaders = h; }, end() {} },
    new URL("https://openplayers.live/api/marketplace/gamingo/return?to=casino"),
  );
  assert.equal(status, 200);
  const electronHeaders = Object.fromEntries(
    Object.entries(routeHeaders).map(([k, v]) => [k, [v]]),
  );

  assert.equal(isGamingoReturnEndpoint("https://openplayers.live/api/marketplace/gamingo/return?to=casino", "https://openplayers.live"), true);
  assert.equal(isGamingoReturnEndpoint("https://openplayers.live/", "https://openplayers.live"), false);

  const preserved = applyAppCspHeaders(
    electronHeaders,
    "https://openplayers.live/api/marketplace/gamingo/return?to=casino",
    "https://openplayers.live",
    csp,
  );
  assert.equal(preserved, electronHeaders);
  assert.match(preserved["content-security-policy"][0], /frame-ancestors 'self' https:\/\/rgs\.gamingo\.partners/);
  assert.match(preserved["content-security-policy"][0], /script-src 'sha256-[A-Za-z0-9+/=]+'/);

  const missingCsp = applyAppCspHeaders(
    { "X-Test": ["1"] },
    "https://openplayers.live/api/marketplace/gamingo/return?to=casino",
    "https://openplayers.live",
    csp,
  );
  assert.deepEqual(missingCsp["Content-Security-Policy"], [csp]);

  const permissiveCsp = applyAppCspHeaders(
    { "Content-Security-Policy": ["default-src *"] },
    "https://openplayers.live/api/marketplace/gamingo/return?to=casino",
    "https://openplayers.live",
    csp,
  );
  assert.deepEqual(permissiveCsp["Content-Security-Policy"], [csp]);

  for (const appPath of ["https://openplayers.live/", "https://openplayers.live/api/marketplace/gamingo"]) {
    const overridden = applyAppCspHeaders(electronHeaders, appPath, "https://openplayers.live", csp);
    assert.deepEqual(overridden["Content-Security-Policy"], [csp]);
    assert.equal(overridden["content-security-policy"], undefined);
  }
});
