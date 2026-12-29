import React from 'react';
import { playMoney } from '../../lib/tournamentMoney';
import { casinoSound } from '../audio/casinoSound';
import { chipStack } from '../logic/bets';

const INK: Readonly<Record<number, string>> = Object.freeze({
  25: '#7b8798', 50: '#3d9be0', 100: '#e8e2d2', 200: '#2bb3a3', 250: '#2bb3a3', 500: '#d43a45', 1000: '#23956a', 2000: '#8a4fd6', 2500: '#8a4fd6', 5000: '#1d1d26', 10000: '#d99a2b',
});
export const CHIP_FACES = Object.freeze([50, 100, 500, 1000, 5000]);

/** Short chip face: 0.5, 1, 25, 5K. */
function faceText(cents: number): string {
  const units = cents / 100;
  return units >= 1000 ? `${units / 1000}K` : String(units);
}

export function ChipFace({ amount, label }: { amount: number; label?: string }) {
  const color = INK[amount] ?? '#d99a2b';
  const light = amount === 100;
  return (
    <svg viewBox="0 0 64 64" className="cg-chip-face" aria-hidden="true">
      <circle cx="32" cy="32" r="31" fill={color} />
      <circle cx="32" cy="32" r="27.5" fill="none" stroke={light ? '#2c6fc4' : '#fff'} strokeWidth="7" strokeDasharray="10.8 10.8" strokeDashoffset="5.4" />
      <circle cx="32" cy="32" r="22.5" fill={color} stroke="rgba(0,0,0,.28)" strokeWidth="1.5" />
      <circle cx="32" cy="32" r="19.5" fill="none" stroke={light ? '#2c6fc4' : 'rgba(255,255,255,.7)'} strokeWidth="1" strokeDasharray="2 2.4" />
      <ellipse cx="25" cy="18" rx="17" ry="9" fill="#fff" opacity=".16" transform="rotate(-28 25 18)" />
      <text x="32" y="33" textAnchor="middle" dominantBaseline="central" fontWeight="800" fontSize={(label ?? faceText(amount)).length > 3 ? 13 : 17} fill={light ? '#1b2c45' : '#fff'}>{label ?? faceText(amount)}</text>
    </svg>
  );
}

/** Chips to bet with. The chosen one lifts out of the rack. */
export function ChipRack({ amounts = CHIP_FACES, value, onSelect, disabled, label = 'Chip value' }: {
  amounts?: readonly number[]; value: number; onSelect: (amount: number) => void; disabled?: boolean; label?: string;
}) {
  return (
    <div className="cg-rack" role="group" aria-label={label}>
      {amounts.map((amount) => (
        <button key={amount} type="button" className="cg-chip" aria-pressed={value === amount} aria-label={playMoney(amount)} disabled={disabled}
          onClick={() => { casinoSound.play('chip-place', { volume: 0.5, rate: 1.15 }); onSelect(amount); }}>
          <ChipFace amount={amount} />
        </button>
      ))}
    </div>
  );
}

/** The stake standing on a betting spot. */
export function BetStack({ amount, faces = CHIP_FACES, won }: { amount: number; faces?: readonly number[]; won?: boolean }) {
  if (!amount) return null;
  const stack = [...chipStack(amount, faces)].reverse();
  return (
    <span className={'cg-stack' + (won ? ' is-won' : '')} aria-hidden="true">
      {stack.map((face, i) => <span key={i} style={{ ['--i' as string]: i }}><ChipFace amount={face} label={i === stack.length - 1 ? undefined : ''} /></span>)}
      <b>{playMoney(amount)}</b>
    </span>
  );
}
