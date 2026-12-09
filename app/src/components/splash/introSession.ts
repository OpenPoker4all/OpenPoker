/** Session flag: Dan's startup card has been shown in this browser session. */
export const INTRO_SEEN_KEY = 'openplayers.intro-seen';
/** A tap this soon after the card leaves on its own was aimed at the card, not the app. */
export const TAP_GUARD_MS = 500;

type FlagStorage = { getItem(key: string): string | null; setItem(key: string, value: string): void };
type ClickTarget = {
  addEventListener(type: 'click', fn: (e: Pick<Event, 'stopPropagation' | 'preventDefault'>) => void, capture: boolean): void;
  removeEventListener(type: 'click', fn: (e: Pick<Event, 'stopPropagation' | 'preventDefault'>) => void, capture: boolean): void;
};

export function introSeen(storage: FlagStorage | null | undefined): boolean {
  try { return storage?.getItem(INTRO_SEEN_KEY) === '1'; }
  catch { return false; }
}

export function markIntroSeen(storage: FlagStorage | null | undefined): void {
  try { storage?.setItem(INTRO_SEEN_KEY, '1'); }
  catch { /* Blocked storage only means the card shows again next load. */ }
}

/** Swallow the first click if it lands within TAP_GUARD_MS; the guard removes itself after one click. */
export function swallowTapWithin(target: ClickTarget, now: () => number = Date.now): () => void {
  const start = now();
  const guard = (e: Pick<Event, 'stopPropagation' | 'preventDefault'>) => {
    target.removeEventListener('click', guard, true);
    if (now() - start >= TAP_GUARD_MS) return;
    e.stopPropagation();
    e.preventDefault();
  };
  target.addEventListener('click', guard, true);
  return () => target.removeEventListener('click', guard, true);
}
