import React from 'react';
import { countUpMs, type WinTier } from '../logic/win';
import { CountUp } from './CountUp';

export type WinShown = Readonly<{ id: number; tier: WinTier; title: string; payout: number; stake: number }>;

/** The win moment over the board. Only a payout above the stake reaches it. Tapping it goes on at once. */
export function WinBanner({ win, onDone }: { win: WinShown | null; onDone: () => void }) {
  if (!win) return null;
  return (
    <button type="button" key={win.id} className={`cg-win is-${win.tier}`} onClick={onDone} aria-label="Continue">
      <span className="cg-win-rays" aria-hidden="true" />
      <span className="cg-win-box">
      <span className="cg-win-title" aria-hidden="true">{win.title}</span>
      <CountUp className="cg-win-amount" from={0} value={win.payout} ms={countUpMs(win.tier)} />
      <span className="cg-win-ratio" aria-hidden="true">{(win.payout / win.stake).toFixed(win.payout % win.stake ? 1 : 0)}× your bet</span>
      </span>
    </button>
  );
}
