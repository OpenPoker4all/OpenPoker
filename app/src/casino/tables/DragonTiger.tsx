import React, { useState } from 'react';
import { casinoSound } from '../audio/casinoSound';
import { CARD } from '../logic/cards';
import { GameCard } from '../ui/GameCard';
import { GameStage } from '../ui/GameStage';
import { pause } from '../ui/useCasino';
import { BetDock, BetZone } from './useSpotBets';
import { useOneBetRound } from './useOneBetRound';

type Side = 'dragon' | 'tiger';
type Result = Readonly<{ dragon: readonly string[]; tiger: readonly string[]; winner: Side | 'tie' }>;
type Table = Readonly<{ dragon: string; tiger: string; open: readonly Side[]; winner: Result['winner'] | null }>;

const EMPTY: Table = Object.freeze({ dragon: '', tiger: '', open: [], winner: null });
const NAMES: Readonly<Record<string, string>> = Object.freeze({ dragon: 'Dragon', tiger: 'Tiger', tie: 'Tie' });
const PROPS = '/assets/ui/casino-games/props';

export function DragonTiger() {
  const [table, setTable] = useState<Table>(EMPTY);
  const reveal = async (r: Result) => {
    for (const side of ['dragon', 'tiger'] as const) {
      casinoSound.play('card-slide', { pan: side === 'dragon' ? -0.5 : 0.5 });
      setTable((t) => ({ ...t, [side]: r[side][0] }));
      await pause(CARD.slide);
    }
    await pause(350);
    casinoSound.play('card-flip', { pan: -0.5 });
    setTable((t) => ({ ...t, open: ['dragon'] }));
    await pause(CARD.flip + 600);
    casinoSound.play('card-flip', { pan: 0.5 });
    setTable((t) => ({ ...t, open: ['dragon', 'tiger'] }));
    await pause(CARD.flip + 200);
    setTable((t) => ({ ...t, winner: r.winner }));
    await pause(250);
  };
  const g = useOneBetRound<Result>({
    game: 'dragontiger', name: 'Dragon Tiger', reset: () => setTable(EMPTY), reveal, label: (s) => NAMES[s] ?? s,
    describe: (r) => (r.winner === 'tie' ? 'Tie' : `${NAMES[r.winner]} wins`),
  });
  return (
    <GameStage
      ref={g.stage} world="salon" name="dragontiger" tab="dragontiger" title="Dragon Tiger" subtitle="One card each. The higher card wins." balance={g.balance} status={g.announced}
      rules={<Rules />} dock={<BetDock bets={g.bets} busy={g.busy} action="Deal" onPlay={g.play} hint="Dragon, Tiger or Tie" loggedIn={!!g.user} />}
    >
      <div className="cg-felt cg-felt-duel">
        {(['dragon', 'tiger'] as const).map((side) => (
          <div key={side} className={`cg-hand cg-beast is-${side}${table.winner === side ? ' is-won' : ''}${table.winner && table.winner !== side && table.winner !== 'tie' ? ' is-lost' : ''}`}>
            <img src={`${PROPS}/${side}.webp`} alt="" />
            <div className="cg-cards">{table[side] ? <GameCard card={table[side]} faceUp={table.open.includes(side)} /> : <span className="cg-card-slot" />}</div>
          </div>
        ))}
        <p className="cg-outcome">{g.outcome}</p>
        <div className="cg-zones">
          <BetZone spot="dragon" label="Dragon" odds="1:1" bets={g.bets} busy={g.busy} won={table.winner === 'dragon'} className="is-green" />
          <BetZone spot="tie" label="Tie" odds="7:1" bets={g.bets} busy={g.busy} won={table.winner === 'tie'} className="is-blue" />
          <BetZone spot="tiger" label="Tiger" odds="1:1" bets={g.bets} busy={g.busy} won={table.winner === 'tiger'} className="is-red" />
        </div>
      </div>
    </GameStage>
  );
}

function Rules() {
  return (
    <>
      <p>One card goes to the Dragon and one to the Tiger. The higher card wins. Aces are high and suits do not matter.</p>
      <table><tbody>
        <tr><th>Bet</th><th>Pays</th></tr>
        <tr><td>Dragon</td><td>1:1</td></tr><tr><td>Tiger</td><td>1:1</td></tr><tr><td>Tie</td><td>7:1</td></tr>
      </tbody></table>
      <p>On a tie, Dragon and Tiger bets lose.</p>
    </>
  );
}
