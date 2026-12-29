import React from 'react';
import { playMoney, signedMoney } from '../../lib/tournamentMoney';
import { countUpMs, type WinTier } from '../logic/win';
import { CountUp } from './CountUp';

export type WinShown = Readonly<{ id: number; tier: WinTier; title: string; payout: number; stake: number; showStake: boolean }>;

/** The win moment over the board. A payout at or below the stake reaches it only in games that ask for it. Tapping it goes on at once. */
export function WinBanner({ win, onDone }: { win: WinShown | null; onDone: () => void }) {
  if (!win) return null;
  return (
    <button type="button" key={win.id} className={`cg-win is-${win.tier === 'back' ? 'win' : win.tier}`} onClick={onDone} aria-label="Continue">
      <span className="cg-win-rays" aria-hidden="true" />
      <span className="cg-win-box">
      <span className="cg-win-title" aria-hidden="true">{win.title}</span>
      <CountUp className="cg-win-amount" from={0} value={win.payout} ms={countUpMs(win.tier)} />
      <span className="cg-win-ratio" aria-hidden="true">{win.showStake
        ? `Bet ${playMoney(win.stake)} · Net ${signedMoney(win.payout - win.stake)}`
        : `${(win.payout / win.stake).toFixed(win.payout % win.stake ? 1 : 0)}× your bet`}</span>
      </span>
    </button>
  );
}
