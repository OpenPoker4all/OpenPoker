import React, { useState } from 'react';
import { casinoSound } from '../audio/casinoSound';
import { CARD, READ_FLIP_MS } from '../logic/cards';
import { GameCard } from '../ui/GameCard';
import { GameStage } from '../ui/GameStage';
import { pause } from '../ui/useCasino';
import { BetDock, BetZone } from './useSpotBets';
import { useOneBetRound } from './useOneBetRound';

type Side = 'player' | 'banker';
type Result = Readonly<{ player: readonly string[]; banker: readonly string[]; playerTotal: number; bankerTotal: number; winner: Side | 'tie' }>;
/** `counted`: cards already added to the total, a beat after they turn. */
type Hand = Readonly<{ cards: readonly string[]; open: number; counted: number }>;
type Table = Readonly<{ player: Hand; banker: Hand; winner: Result['winner'] | null }>;

const EMPTY: Table = Object.freeze({ player: { cards: [], open: 0, counted: 0 }, banker: { cards: [], open: 0, counted: 0 }, winner: null });
const NAMES: Readonly<Record<string, string>> = Object.freeze({ player: 'Player', banker: 'Banker', tie: 'Tie' });
const RANK_POINTS = (card: string) => (card[0] === 'A' ? 1 : 'TJQK'.includes(card[0]) ? 0 : Number(card[0]));
const total = (hand: Hand) => hand.cards.slice(0, hand.counted).reduce((sum, c) => sum + RANK_POINTS(c), 0) % 10;
const WINS: Readonly<Record<string, string>> = Object.freeze({ player: 'Player wins', banker: 'Banker wins', tie: 'Tie' });

export function Baccarat() {
  const [table, setTable] = useState<Table>(EMPTY);
  const deal = async (side: Side, card: string) => {
    casinoSound.play('card-slide', { pan: side === 'player' ? -0.4 : 0.4 });
    setTable((t) => ({ ...t, [side]: { ...t[side], cards: [...t[side].cards, card] } }));
    await pause(CARD.gap);
  };
  const turn = async (side: Side, open: number, ms: number) => {
    casinoSound.play('card-flip', { pan: side === 'player' ? -0.4 : 0.4 });
    setTable((t) => ({ ...t, [side]: { ...t[side], open } }));
    await pause(READ_FLIP_MS);
    setTable((t) => ({ ...t, [side]: { ...t[side], counted: open } }));
    await pause(ms - READ_FLIP_MS);
  };
  const reveal = async (r: Result) => {
    await deal('player', r.player[0]); await deal('banker', r.banker[0]); await deal('player', r.player[1]); await deal('banker', r.banker[1]);
    await pause(500);
    await turn('player', 2, 1400); await turn('banker', 2, 1400);
    for (const side of ['player', 'banker'] as const) {
      if (r[side].length < 3) continue;
      await deal(side, r[side][2]); await pause(500); await turn(side, 3, 1400);
    }
    setTable((t) => ({ ...t, winner: r.winner }));
    await pause(350);
  };
  const g = useOneBetRound<Result>({
    game: 'baccarat', name: 'Baccarat', reset: () => setTable(EMPTY), reveal, label: (s) => NAMES[s] ?? s,
    describe: (r) => `${WINS[r.winner]}, ${r.playerTotal} to ${r.bankerTotal}`,
  });
  return (
    <GameStage
      ref={g.stage} world="salon" name="baccarat" tab="baccarat" title="Baccarat" subtitle="Punto Banco. Closest to nine wins." balance={g.balance} status={g.announced}
      rules={<Rules />} dock={<BetDock bets={g.bets} busy={g.busy} action="Deal" onPlay={g.play} hint="Player, Banker or Tie" loggedIn={!!g.user} />}
    >
      <div className="cg-felt cg-felt-duel">
        {(['player', 'banker'] as const).map((side) => (
          <div key={side} className={`cg-hand is-${side}${table.winner === side ? ' is-won' : ''}`}>
            <h2>{NAMES[side]} <b className="cg-total">{table[side].counted ? total(table[side]) : '·'}</b></h2>
            <div className="cg-cards">{table[side].cards.length
              ? table[side].cards.map((c, i) => <GameCard key={i} card={c} faceUp={i < table[side].open} dim={!!table.winner && table.winner !== side && table.winner !== 'tie'} />)
              : <><span className="cg-card-slot" /><span className="cg-card-slot" /></>}</div>
          </div>
        ))}
        <p className="cg-outcome">{g.outcome}</p>
        <div className="cg-zones">
          <BetZone spot="player" label="Player" odds="1:1" bets={g.bets} busy={g.busy} won={table.winner === 'player'} className="is-blue" />
          <BetZone spot="tie" label="Tie" odds="8:1" bets={g.bets} busy={g.busy} won={table.winner === 'tie'} className="is-green" />
          <BetZone spot="banker" label="Banker" odds="0.95:1" bets={g.bets} busy={g.busy} won={table.winner === 'banker'} className="is-red" />
        </div>
      </div>
    </GameStage>
  );
}

function Rules() {
  return (
    <>
      <p>Bet on the hand you think ends closer to nine. Aces count one, tens and faces count zero, and only the last digit of the total matters. A third card follows the fixed drawing rules.</p>
      <table><tbody>
        <tr><th>Bet</th><th>Pays</th></tr>
        <tr><td>Player</td><td>1:1</td></tr><tr><td>Banker</td><td>0.95:1</td></tr><tr><td>Tie</td><td>8:1</td></tr>
      </tbody></table>
      <p>On a tie, Player and Banker bets are returned.</p>
    </>
  );
}
