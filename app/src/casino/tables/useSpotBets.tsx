// Chips on a felt: shared by roulette (many spots) and the one-bet tables.
import React, { useState } from 'react';
import { useApp } from '../../lib/store';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound } from '../audio/casinoSound';
import { NO_BETS, doubleBets, moveChip, placeChip, spotTotals, stakeOf, undoChip, type Placed, type SpotTotals } from '../logic/bets';
import { BetStack, ChipRack } from '../ui/Chip';
import { usePlayKey } from '../ui/useCasino';

const TABLE_MAX = 1_000_000;
const FIRST_CHIP = 500;

export type SpotBets = Readonly<{
  placed: Placed; totals: SpotTotals; stake: number; chip: number; last: Placed;
  setChip: (amount: number) => void; place: (spot: string) => void; undo: () => void; clear: () => void; double: () => void;
  /** Bets for the next round: the chips on the felt, or the last round's when it is empty. */
  take: () => Placed;
  finish: () => void; restore: (bets: Placed) => void;
}>;

export function useSpotBets({ single, balance, locked, name }: { single: boolean; balance: number; locked: boolean; name: string }): SpotBets {
  const { toast } = useApp();
  const [placed, setPlaced] = useState<Placed>(NO_BETS);
  const [last, setLast] = useState<Placed>(NO_BETS);
  const [chip, setChip] = useState(FIRST_CHIP);
  const limit = Math.min(TABLE_MAX, balance);
  const refuse = () => toast({ kind: 'error', title: name, body: `That is more than ${balance < TABLE_MAX ? 'your Play Money balance' : 'the table maximum'}.` });
  const change = (next: Placed, cue: 'chip-place' | 'chip-stack') => {
    if (next === placed) { refuse(); return; }
    casinoSound.play(cue, { rate: 0.95 + Math.random() * 0.1 });
    setPlaced(next);
  };
  return {
    placed, totals: spotTotals(placed), stake: stakeOf(placed), chip, last, setChip,
    place: (spot) => { if (!locked) change((single ? moveChip : placeChip)(placed, spot, chip, limit), 'chip-place'); },
    undo: () => { casinoSound.play('chip-place', { rate: 0.8, volume: 0.6 }); setPlaced(undoChip(placed)); },
    clear: () => { casinoSound.play('chip-stack', { rate: 0.85, volume: 0.6 }); setPlaced(NO_BETS); },
    double: () => change(doubleBets(placed, limit), 'chip-stack'),
    take: () => {
      const bets = placed.length ? placed : last;
      if (!bets.length) return NO_BETS;
      if (stakeOf(bets) > limit) { refuse(); return NO_BETS; }
      if (!placed.length) { setPlaced(bets); casinoSound.play('chip-stack'); }
      setLast(bets);
      return bets;
    },
    finish: () => setPlaced(NO_BETS),
    restore: setPlaced,
  };
}

/** The dock of a table game: chips, stake, edit buttons and the one main action. */
export function BetDock({ bets, busy, action, onPlay, hint, loggedIn }: {
  bets: SpotBets; busy: boolean; action: string; onPlay: () => void; hint: string; loggedIn: boolean;
}) {
  const again = !bets.placed.length && bets.last.length > 0;
  const idle = busy || !bets.placed.length;
  const ready = !busy && (!loggedIn || again || bets.placed.length > 0);
  usePlayKey(onPlay, ready);
  return (
    <>
      <ChipRack value={bets.chip} onSelect={bets.setChip} disabled={busy} />
      <div className="cg-readout" aria-hidden="true">
        <small>{bets.stake ? 'Your bet' : again ? 'Last bet' : 'Place your bet'}</small>
        <b>{bets.stake ? playMoney(bets.stake) : again ? playMoney(stakeOf(bets.last)) : hint}</b>
      </div>
      <div className="cg-edit">
        <button type="button" className="cg-toggle" disabled={idle} onClick={bets.undo}>Undo</button>
        <button type="button" className="cg-toggle" disabled={idle} onClick={bets.clear}>Clear</button>
        <button type="button" className="cg-toggle" disabled={idle} onClick={bets.double} aria-label="Double the bet">×2</button>
      </div>
      <button type="button" className="cg-act is-main" disabled={!ready} onClick={onPlay}>{!loggedIn ? 'Log in to play' : again ? `Rebet and ${action.toLowerCase()}` : action}</button>
    </>
  );
}

/** One betting area on a felt. */
export function BetZone({ spot, label, odds, bets, busy, won, className = '', children }: {
  spot: string; label: string; odds: string; bets: SpotBets; busy: boolean; won?: boolean; className?: string; children?: React.ReactNode;
}) {
  const amount = bets.totals[spot] ?? 0;
  return (
    <button type="button" className={`cg-zone ${className}${won ? (amount ? ' is-won' : ' is-hit') : ''}`} disabled={busy} onClick={() => bets.place(spot)}
      aria-label={`${label}, pays ${odds}${amount ? `, your bet ${playMoney(amount)}` : ''}`}>
      {children}
      <b>{label}</b><small>{odds}</small>
      <BetStack amount={amount} won={won} />
    </button>
  );
}
