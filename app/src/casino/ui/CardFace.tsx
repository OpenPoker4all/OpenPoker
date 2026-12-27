import React from 'react';
import { cornerOf, isPipDown, pipsOf } from '../logic/cardFace';

const SHAPES: Readonly<Record<string, string>> = Object.freeze({
  h: 'M12 21.5C5 15.5 2 11.8 2 8 2 5 4.3 3 6.9 3 9.1 3 11 4.3 12 6.4 13 4.3 14.9 3 17.1 3 19.7 3 22 5 22 8 22 11.8 19 15.5 12 21.5Z',
  d: 'M12 1.5C14 5.5 17 9 20 12 17 15 14 18.5 12 22.5 10 18.5 7 15 4 12 7 9 10 5.5 12 1.5Z',
  s: 'M12 2C14 6 21 9.5 21 14.2 21 17 19 18.8 16.7 18.8 15 18.8 13.6 18 12.8 16.7 13 19.3 13.8 21 15.5 22H8.5C10.2 21 11 19.3 11.2 16.7 10.4 18 9 18.8 7.3 18.8 5 18.8 3 17 3 14.2 3 9.5 10 6 12 2Z',
  c: 'M12 2A4.7 4.7 0 0 0 7.8 8.8 4.7 4.7 0 1 0 11.2 16C11.1 19 10.3 20.9 8.5 22H15.5C13.7 20.9 12.9 19 12.8 16A4.7 4.7 0 1 0 16.2 8.8 4.7 4.7 0 0 0 12 2Z',
});
const COURT_SIZE = 34;
const PIP_SIZE = 19;

/** One suit mark, centred on x and y. */
export function Suit({ suit, x, y, size, down }: { suit: string; x: number; y: number; size: number; down?: boolean }) {
  return <path d={SHAPES[suit]} transform={`translate(${x} ${y}) scale(${size / 24}) ${down ? 'rotate(180) ' : ''}translate(-12 -12)`} />;
}

function Corner({ rank, suit }: { rank: string; suit: string }) {
  return <><text x="12" y="20" textAnchor="middle" className="cg-face-rank" {...(rank === 'T' ? { textLength: 17, lengthAdjust: 'spacingAndGlyphs' as const } : {})}>{cornerOf(rank)}</text><Suit suit={suit} x={12} y={30} size={12} /></>;
}

function Court({ rank, suit }: { rank: string; suit: string }) {
  return (
    <>
      <rect x="25" y="17" width="50" height="106" rx="5" className="cg-face-court" />
      <text x="50" y="66" textAnchor="middle" className="cg-face-letter">{rank}</text>
      <Suit suit={suit} x={50} y={91} size={COURT_SIZE} />
    </>
  );
}

/** A playing card drawn as shapes, so it stays sharp at every size. */
export function CardFace({ card }: { card: string }) {
  const rank = card.slice(0, -1);
  const suit = card.slice(-1);
  return (
    <svg className={`cg-face-card is-${suit}`} viewBox="0 0 100 140" aria-hidden="true">
      <Corner rank={rank} suit={suit} />
      <g transform="rotate(180 50 70)"><Corner rank={rank} suit={suit} /></g>
      {rank === 'A' && <Suit suit={suit} x={50} y={70} size={46} />}
      {'JQK'.includes(rank) && <Court rank={rank} suit={suit} />}
      {pipsOf(rank).map((p) => <Suit key={`${p.x}-${p.y}`} suit={suit} x={p.x} y={p.y} size={PIP_SIZE} down={isPipDown(p)} />)}
    </svg>
  );
}
