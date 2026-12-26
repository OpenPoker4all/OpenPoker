import { APP_BUILD, APP_VERSION } from './version.ts';

export type ServerVersion = { version: string; build: string; time?: string | null };

/** Reads the deployed identity; null means it could not be verified (offline). */
export async function readServerVersion(): Promise<ServerVersion | null> {
  try {
    const res = await fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data || typeof data.version !== 'string' || typeof data.build !== 'string') return null;
    return data as ServerVersion;
  } catch {
    return null;
  }
}

/** A build without dist/version.json reports `dev`; never lock local dev. */
export function isCurrentVersion(server: ServerVersion): boolean {
  if (server.build === 'dev' || server.version === 'dev') return true;
  return server.version === APP_VERSION && server.build === APP_BUILD;
}

/**
 * A recovery code is on screen. It is shown only once, and a player who comes back from saving it elsewhere
 * is just when the app looks for an update: the update waits for the next look.
 */
export function showsOneTimeCode(page: Pick<Document, 'querySelector'> = document): boolean {
  return page.querySelector('.recovery-code') !== null;
}

export async function dropStaleCaches(): Promise<void> {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    }
  } catch { /* cache API unavailable */ }
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
  } catch { /* worker API unavailable */ }
}

/** Unique URL so a reload is never treated as the same document. */
export function reloadForBuild(server: ServerVersion): void {
  const url = new URL(window.location.href);
  url.searchParams.set('v', server.build);
  url.searchParams.set('u', String(Date.now()));
  window.location.replace(url.toString());
}

/**
 * Checks the deployed build and forces an update when this client is stale.
 * Returns false when the page is being replaced.
 */
export async function ensureCurrentVersion(): Promise<boolean> {
  const server = await readServerVersion();
  if (!server || isCurrentVersion(server)) return true;
  await dropStaleCaches();
  reloadForBuild(server);
  return false;
}

/**
 * For an action that names what its sender reviewed. The check on that name is made by this build's
 * server, and a page can outlive its server: after a rollback an older build answers, which reads no
 * such name and decides on whatever is current. So the action goes only to a server that has just said
 * it is this build. Any other answer replaces the page, no answer leaves it, and the action is not sent.
 */
export async function confirmSameBuild(): Promise<void> {
  const server = await readServerVersion();
  if (!server) throw new Error('The server did not confirm its version, so nothing was sent. Try again.');
  // Both names must be the page's own. isCurrentVersion is the update gate's question: it also lets through a
  // server that cannot name its build, so that no page is locked on one. Here such an answer confirms nothing.
  if (server.version === APP_VERSION && server.build === APP_BUILD) return;
  await dropStaleCaches();
  reloadForBuild(server);
  throw new Error('This page is from another version of the app and is being reloaded. Nothing was sent.');
}
