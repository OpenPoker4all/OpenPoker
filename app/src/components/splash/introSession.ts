/** Session flag: Dan's startup card has been shown in this browser session. */
export const INTRO_SEEN_KEY = 'openplayers.intro-seen';
/** A tap this soon after the card leaves on its own was aimed at the card, not the app. */
export const TAP_GUARD_MS = 500;
/** How far around the "Tap to continue" pill a late tap still counts as aimed at it. */
export const TAP_GUARD_MARGIN_PX = 24;

export type GuardRect = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
type GuardEvent = Pick<Event, 'stopPropagation' | 'preventDefault'> & { readonly clientX?: number; readonly clientY?: number };

type FlagStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type ClickTarget = {
  addEventListener(type: 'click', fn: (e: GuardEvent) => void, capture: boolean): void;
  removeEventListener(type: 'click', fn: (e: GuardEvent) => void, capture: boolean): void;
};

export function introSeen(storage: FlagStorage | null | undefined): boolean {
  try { return storage?.getItem(INTRO_SEEN_KEY) === '1'; }
  catch { return false; }
}

export function markIntroSeen(storage: FlagStorage | null | undefined): void {
  try { storage?.setItem(INTRO_SEEN_KEY, '1'); }
  catch { /* Blocked storage only means the card shows again next load. */ }
}

/** Whether a click lands on the pill or within TAP_GUARD_MARGIN_PX of it. */
export function nearRect(rect: GuardRect, x: number | undefined, y: number | undefined): boolean {
  if (x == null || y == null) return false;
  const m = TAP_GUARD_MARGIN_PX;
  return x >= rect.left - m && x <= rect.right + m && y >= rect.top - m && y <= rect.bottom + m;
}

/**
 * Swallow the first click if it lands within TAP_GUARD_MS on or near the pill the player was reaching for.
 * The guard removes itself after one click; a click anywhere else passes untouched.
 */
export function swallowTapWithin(target: ClickTarget, rect: GuardRect, now: () => number = Date.now): () => void {
  const start = now();
  const guard = (e: GuardEvent) => {
    target.removeEventListener('click', guard, true);
    if (now() - start >= TAP_GUARD_MS || !nearRect(rect, e.clientX, e.clientY)) return;
    e.stopPropagation();
    e.preventDefault();
  };
  target.addEventListener('click', guard, true);
  return () => target.removeEventListener('click', guard, true);
}
