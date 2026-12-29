// What every casino game page needs: signed requests, a balance that does not reveal a result early, and pauses.
import { useCallback, useEffect, useRef, useState } from 'react';
import { getToken } from '../../lib/api';
import { isMotionOff } from '../../lib/motion';
import { createPlayKeyGate } from '../../lib/playKeyGate';
import { useApp } from '../../lib/store';

/** A refused request. `status` tells a round that no longer exists (404) from a lost connection (0). */
export class CasinoError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}
const NO_ANSWER = 'The game server did not answer. Try again.';
export const isGone = (e: unknown): boolean => e instanceof CasinoError && e.status === 404;

async function casinoRequest<T>(address: string, init: RequestInit): Promise<T> {
  const res = await fetch(address, {
    ...init,
    headers: { 'content-type': 'application/json', authorization: `Bearer ${getToken()}` },
  }).catch(() => { throw new CasinoError(NO_ANSWER, 0); });
  const data = await res.json().catch(() => null);
  if (!data) throw new CasinoError(NO_ANSWER, 0);
  if (!res.ok || data.error) throw new CasinoError(data.error || NO_ANSWER, res.status);
  return data as T;
}

export const casinoPost = <T,>(game: string, body: unknown): Promise<T> => casinoRequest<T>(`/api/games/${encodeURIComponent(game)}`, { method: 'POST', body: JSON.stringify(body) });
export const casinoHistory = <T,>(game: string): Promise<T> => casinoRequest<T>(`/api/games/${encodeURIComponent(game)}/history`, { method: 'GET' });

const REDUCED_MS = 60;
/** Waits for a beat of the show; nearly instant when animations are off. */
export const pause = (ms: number): Promise<void> => new Promise((done) => { window.setTimeout(done, isMotionOff() ? Math.min(ms, REDUCED_MS) : ms); });

/** The balance on the table. The stake leaves it at once and the payout arrives only when the result is shown. */
export function useWallet() {
  const { user, refreshUser } = useApp();
  const [held, setHeld] = useState<number | null>(null);
  const balance = held ?? user?.balance ?? 0;
  const latest = useRef(balance);
  latest.current = balance;
  const round = useRef(0);
  const stake = useCallback((amount: number) => { round.current += 1; setHeld(latest.current - amount); }, []);
  const syncing = useRef<Promise<void>>(Promise.resolve());
  /** The server took the stake of a round that goes on: the rest of the app shows the new balance too. */
  const accepted = useCallback(() => { syncing.current = refreshUser().catch(() => { /* settling refreshes again */ }); }, [refreshUser]);
  const settle = useCallback(async (after?: number) => {
    const mine = round.current;
    if (after !== undefined) setHeld(after);
    await syncing.current; // so an older balance never lands after the final one
    try { await refreshUser(); } finally { if (round.current === mine) setHeld(null); /* a newer round keeps its own balance */ }
  }, [refreshUser]);
  return { user, balance, stake, accepted, settle };
}

/** False once the page is gone, so a finished request never touches an unmounted game. */
export function useAlive() {
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  return alive;
}

/** Space plays the main action, once the player has pressed inside the game (see `createPlayKeyGate`). */
export function usePlayKey(action: () => void, enabled: boolean) {
  const run = useRef(action);
  run.current = action;
  const [gate] = useState(createPlayKeyGate);
  useEffect(() => {
    const onPress = (e: PointerEvent) => gate.press(e.target);
    window.addEventListener('pointerdown', onPress, true);
    window.addEventListener('blur', gate.leave);
    return () => {
      window.removeEventListener('pointerdown', onPress, true);
      window.removeEventListener('blur', gate.leave);
    };
  }, [gate]);
  useEffect(() => {
    if (!enabled) return undefined;
    const onKey = (e: KeyboardEvent) => {
      if (!gate.allows(e)) return;
      e.preventDefault();
      run.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [enabled, gate]);
}
