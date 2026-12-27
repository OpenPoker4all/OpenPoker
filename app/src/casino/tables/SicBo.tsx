import React, { useState } from 'react';
import { casinoSound } from '../audio/casinoSound';
import { GameStage } from '../ui/GameStage';
import { pause } from '../ui/useCasino';
import { BetDock, BetZone } from './useSpotBets';
import { useOneBetRound } from './useOneBetRound';

type Result = Readonly<{ dice: readonly number[]; sum: number; triple: boolean }>;
type Phase = 'ready' | 'shaking' | 'rolling' | 'shown';

/** What each exact total pays on top of the stake. The server pays these plus the stake. */
export const TOTAL_ODDS: Readonly<Record<number, number>> = Object.freeze({
  4: 60, 5: 30, 6: 17, 7: 12, 8: 8, 9: 6, 10: 6, 11: 6, 12: 6, 13: 8, 14: 12, 15: 17, 16: 30, 17: 60,
});
const TOTALS = Object.keys(TOTAL_ODDS).map(Number);
const PIPS: readonly (readonly number[])[] = [[5], [1, 9], [1, 5, 9], [1, 3, 7, 9], [1, 3, 5, 7, 9], [1, 3, 4, 6, 7, 9]];
/** Turns that bring each face to the front; faces are placed in casino-tables.css. */
const FACING: readonly (readonly [number, number])[] = [[0, 0], [0, -90], [-90, 0], [90, 0], [0, 90], [0, 180]];
const NAMES: Readonly<Record<string, string>> = Object.freeze({ small: 'Small', big: 'Big', triple: 'Any triple' });

function Die({ value, order, roll }: { value: number; order: number; roll: number }) {
  const [x, y] = FACING[value - 1];
  const turns = roll * 360 * (order + 2);
  return (
    <span className="cg-die" role="img" aria-label={String(value)} style={{ ['--order' as string]: order }}>
      <span className="cg-cube" style={{ transform: `rotateX(${x + turns}deg) rotateY(${y + turns}deg)` }}>
        {PIPS.map((cells, face) => (
          <span key={face} className={`cg-face is-${face + 1}`}>{cells.map((c) => <i key={c} style={{ gridArea: `${Math.ceil(c / 3)} / ${((c - 1) % 3) + 1}` }} />)}</span>
        ))}
      </span>
    </span>
  );
}

const wins = (spot: string, r: Result | null): boolean => !!r && (spot === 'triple' ? r.triple
  : spot === 'big' ? !r.triple && r.sum >= 11 : spot === 'small' ? !r.triple && r.sum <= 10 : spot === `total${r.sum}`);

export function SicBo() {
  const [phase, setPhase] = useState<Phase>('ready');
  const [dice, setDice] = useState<readonly number[]>([6, 3, 1]);
  const [roll, setRoll] = useState(0);
  const [shown, setShown] = useState<Result | null>(null);
  const [history, setHistory] = useState<readonly Result[]>([]);
  const reveal = async (r: Result) => {
    setPhase('shaking'); casinoSound.play('dice-shake');
    await pause(1150);
    setPhase('rolling'); setDice(r.dice); setRoll((n) => n + 1); casinoSound.play('dice-roll');
    await pause(1500);
    setPhase('shown'); setShown(r); setHistory((h) => [r, ...h].slice(0, 9));
    await pause(300);
  };
  const g = useOneBetRound<Result>({
    game: 'sicbo', name: 'Sic Bo', reset: () => setShown(null), reveal, label: (s) => NAMES[s] ?? `Total ${s.slice(5)}`,
    describe: (r) => `${r.dice.join(', ')}. Total ${r.sum}${r.triple ? ', triple' : ''}`,
  });
  const zone = (spot: string, label: string, odds: string, className = '') => (
    <BetZone key={spot} spot={spot} label={label} odds={odds} bets={g.bets} busy={g.busy} won={wins(spot, shown)} className={className} />
  );
  return (
    <GameStage
      ref={g.stage} world="salon" name="sicbo" tab="sicbo" title="Sic Bo" subtitle="Three dice under the golden cup." balance={g.balance} status={g.announced}
      rules={<Rules />} dock={<BetDock bets={g.bets} busy={g.busy} action="Roll" onPlay={g.play} hint="Choose a result" loggedIn={!!g.user} />}
    >
      <div className="cg-felt cg-felt-dice">
        <div className={`cg-tray is-${phase}`}>
          <div className="cg-dice">{dice.map((d, i) => <Die key={i} value={d} order={i} roll={roll} />)}</div>
          <img className="cg-cup" src="/assets/ui/casino-games/props/dice-cup.webp" alt="" />
        </div>
        <p className="cg-outcome">{g.outcome}</p>
        {!!history.length && <ol className="cg-past" aria-label="Last totals">{history.map((r, i) => <li key={history.length - i} className={r.triple ? 'is-green' : r.sum > 10 ? 'is-red' : 'is-blue'}>{r.sum}</li>)}</ol>}
        <div className="cg-zones">
          {zone('small', 'Small', '4 to 10 · 1:1', 'is-blue')}{zone('triple', 'Any triple', '29:1', 'is-green')}{zone('big', 'Big', '11 to 17 · 1:1', 'is-red')}
        </div>
        <div className="cg-totals" role="group" aria-label="Exact total">{TOTALS.map((t) => zone(`total${t}`, String(t), `${TOTAL_ODDS[t]}:1`))}</div>
      </div>
    </GameStage>
  );
}

function Rules() {
  return (
    <>
      <p>Three dice are shaken under the cup. Bet on the total, its size, or a triple. Small and Big lose when all three dice match.</p>
      <table><tbody>
        <tr><th>Bet</th><th>Pays</th></tr>
        <tr><td>Small (4 to 10)</td><td>1:1</td></tr><tr><td>Big (11 to 17)</td><td>1:1</td></tr><tr><td>Any triple</td><td>29:1</td></tr>
        {TOTALS.slice(0, 7).map((t) => <tr key={t}><td>Total {t} or {21 - t}</td><td>{TOTAL_ODDS[t]}:1</td></tr>)}
      </tbody></table>
    </>
  );
}
