import React from 'react';
import { cornerOf, isPipDown, pipsOf, SUIT_SHAPES } from '../logic/cardFace';

const COURT_SIZE = 34;
const PIP_SIZE = 19;

/** One suit mark, centred on x and y. */
export function Suit({ suit, x, y, size, down }: { suit: string; x: number; y: number; size: number; down?: boolean }) {
  return <path d={SUIT_SHAPES[suit]} transform={`translate(${x} ${y}) scale(${size / 24}) ${down ? 'rotate(180) ' : ''}translate(-12 -12)`} />;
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
