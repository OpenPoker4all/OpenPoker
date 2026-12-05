export const MAX_STARTUP_GRACE_MS = 30_000;
export function normalizeStartupGrace(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(MAX_STARTUP_GRACE_MS, n) : 0;
}
export function startupDeadline(now, value) { return now + normalizeStartupGrace(value); }
export function startupHoldConfigured(value) { return typeof value === 'string' && value.length > 0; }
export function startupHoldReleased({ now, deadline, holdConfigured, fileExists, released = false }) {
  return released || !holdConfigured || (now >= deadline && fileExists);
}
