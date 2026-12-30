// Response size and caching rules for the public server (2026-12-07 phone speed audit).
// The lobby polled a 3.9 MB uncompressed tournament list every 30 s, and the 2.2 MB app bundle
// was sent uncompressed and re-validated hourly. These helpers keep each response small.

import path from 'node:path';
import zlib from 'node:zlib';
import { promisify } from 'node:util';

const brotliAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

/** Finished events that started longer ago than this leave the public lobby list. Measured from
 * the start, so two days keep yesterday's results visible even for events that ran for hours. */
export const FINISHED_LIST_WINDOW_MS = 48 * 60 * 60 * 1000;
/** Smaller bodies are not worth the CPU or the extra header. */
export const MIN_COMPRESS_BYTES = 1024;

const YEAR_SECONDS = 365 * 24 * 60 * 60;
// Vite names build output name-<hash>.ext, so a changed file always gets a new URL.
const HASHED_ASSET = /-[A-Za-z0-9_-]{8,}\.(?:js|css|woff2|png|jpg|jpeg|webp|svg|gif)$/;

/** br, gzip or null, from an Accept-Encoding header; a q=0 entry is refused. */
export function negotiateEncoding(acceptEncoding) {
  if (typeof acceptEncoding !== 'string' || !acceptEncoding) return null;
  const offered = new Map();
  for (const part of acceptEncoding.toLowerCase().split(',')) {
    const [name, ...params] = part.trim().split(';');
    const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    offered.set(name.trim(), q ? Number(q.slice(2)) : 1);
  }
  for (const encoding of ['br', 'gzip']) if ((offered.get(encoding) ?? 0) > 0) return encoding;
  return null;
}

/** Text-like content types shrink well; images, audio and fonts are already compressed. */
export function isCompressible(contentType) {
  const type = String(contentType || '').split(';')[0].trim().toLowerCase();
  return type.startsWith('text/') || type === 'application/json' || type === 'application/manifest+json'
    || type === 'image/svg+xml' || type === 'application/javascript' || type === 'application/wasm';
}

/** Cache-Control for a static file: hashed build assets forever, HTML and the service worker never. */
export function staticCacheControl(file) {
  const base = path.basename(file);
  if (path.extname(base).toLowerCase() === '.html' || base === 'sw.js') return 'no-store';
  if (file.split(path.sep).includes('dist') && HASHED_ASSET.test(base)) return `public, max-age=${YEAR_SECONDS}, immutable`;
  return 'public, max-age=3600';
}

/** Whether a tournament row belongs in the lobby list sent to `registered`'s owner. */
export function keepInTournamentList(t, now, registered) {
  if (t.status !== 'completed' && t.status !== 'cancelled') return true;
  if (registered.has(t.id)) return true;
  const start = Date.parse(t.start_at);
  return !Number.isFinite(start) || now - start <= FINISHED_LIST_WINDOW_MS;
}

const brotliOptions = (body, best) => ({ params: {
  [zlib.constants.BROTLI_PARAM_QUALITY]: best ? 11 : 4,
  [zlib.constants.BROTLI_PARAM_SIZE_HINT]: body.length,
} });

/** Compress `body` for `encoding` at a fast level: per-request JSON of a few hundred KB at most. */
export function compressBody(body, encoding) {
  return encoding === 'br' ? zlib.brotliCompressSync(body, brotliOptions(body, false)) : zlib.gzipSync(body, { level: 6 });
}

/**
 * The same on the zlib thread pool, so large static files never block the event loop. Each compression that
 * has begun holds a few hundred KB outside the JavaScript heap, and the process does not give all of it back.
 * When everyone reloads the lobby at once, a limited number begin and the others wait their turn. The limit
 * is well above the pool's four threads: a place is only passed on between turns of a busy event loop.
 */
export const MAX_COMPRESSIONS = 32;
let compressing = 0;
const waiting = [];
export async function compressBodyAsync(body, encoding, { best = false } = {}) {
  if (compressing < MAX_COMPRESSIONS) compressing += 1;
  else await new Promise((resolve) => { waiting.push(resolve); }); // takes over the place of one that ended
  try {
    return await (encoding === 'br' ? brotliAsync(body, brotliOptions(body, best)) : gzipAsync(body, { level: best ? 9 : 6 }));
  } finally {
    const next = waiting.shift();
    if (next) next(); else compressing -= 1;
  }
}
