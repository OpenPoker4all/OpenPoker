import React from 'react';
import type { SlotGame } from '../../lib/slotGames';
import { playMoney } from '../../lib/tournamentMoney';
import { SYMBOL_KEYS, symbolArt, symbolName } from './symbols';

export type SlotRules = Readonly<{ paytable: Readonly<Record<string, readonly number[]>>; paylines: readonly (readonly number[])[]; lineCount: number; minMatch: number }>;

/** What each symbol pays at the chosen bet, and the ten lines. */
export function Paytable({ game, rules, bet }: { game: SlotGame; rules: SlotRules | null; bet: number }) {
  if (!rules) return <p>The paytable could not be loaded. Close this and open it again in a moment.</p>;
  const perLine = bet / rules.lineCount;
  return (
    <>
      <p>Match three or more from the left on any of the {rules.lineCount} lines. {symbolName(game.id, 'wild')} stands in for every other symbol. Prizes below are for a {playMoney(bet)} bet.</p>
      <ul className="cg-pays">
        {SYMBOL_KEYS.map((key) => (
          <li key={key}>
            <img src={symbolArt(game.id, key)} alt="" />
            <div>
              <b>{symbolName(game.id, key)}{key === 'wild' && <em>Wild</em>}</b>
              <dl>{rules.paytable[key].map((_, i, all) => {
                const n = all.length - 1 - i;
                return <div key={n}><dt>{n + rules.minMatch}×</dt><dd>{playMoney(Math.floor(perLine * all[n]))}</dd></div>;
              })}</dl>
            </div>
          </li>
        ))}
      </ul>
      <h3>Lines</h3>
      <ul className="cg-paylines">
        {rules.paylines.map((rows, i) => (
          <li key={i}><svg viewBox="0 0 50 30" aria-label={`Line ${i + 1}`} role="img">
            {rows.map((row, reel) => <rect key={reel} x={reel * 10 + 1} y={row * 10 + 1} width="8" height="8" rx="2" />)}
          </svg><small>{i + 1}</small></li>
        ))}
      </ul>
      <p>{game.volatility} volatility: {game.volatility === 'High' ? 'wins come less often and can be larger' : game.volatility === 'Low' ? 'wins come more often and are usually smaller' : 'a balance of smaller and larger wins'}. Over time the game pays back less than is bet.</p>
    </>
  );
}
