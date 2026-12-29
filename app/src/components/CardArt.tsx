import React from 'react';
import { cornerOf, isPipDown, pipsOf } from '../casino/logic/cardFace';
import { Suit } from '../casino/ui/CardFace';
import type { CardFront } from './cardFronts';

/** Pips are squeezed into the space right of the big corner index. */
const pipX = (x: number) => 66 + (x - 50) * 1.25;
const TEN = { textLength: 40, lengthAdjust: 'spacingAndGlyphs' } as const;

function Index({ rank, suit }: { rank: string; suit: string }) {
  return (
    <g className="card-art-index">
      <text x="5" y="37" className="card-art-rank" {...(rank === 'T' ? TEN : {})}>{cornerOf(rank)}</text>
      <g className="card-art-suit"><Suit suit={suit} x={19} y={56} size={25} /></g>
    </g>
  );
}

function Pips({ rank, suit }: { rank: string; suit: string }) {
  if (rank === 'A') return <><circle cx="62" cy="88" r="30" className="card-art-ring" /><Suit suit={suit} x={62} y={88} size={38} /></>;
  if ('JQK'.includes(rank)) {
    return (
      <>
        <rect x="43" y="10" width="49" height="120" rx="5" className="card-art-court" />
        <text x="67.5" y="72" textAnchor="middle" className="card-art-letter">{rank}</text>
        <Suit suit={suit} x={67.5} y={99} size={30} />
      </>
    );
  }
  return <>{pipsOf(rank).map((p) => <Suit key={`${p.x}-${p.y}`} suit={suit} x={pipX(p.x)} y={70 + (p.y - 70) * 1.2} size={20} down={isPipDown(p)} />)}</>;
}

/** A poker card drawn as shapes: it fills the card edge to edge and stays sharp at every size. */
export function CardArt({ card, front }: { card: string; front: CardFront }) {
  const rank = card[0];
  const suit = card[1];
  return (
    <svg className={`card-art is-${front.layout}`} viewBox="0 0 100 140" preserveAspectRatio="xMinYMin slice" aria-hidden="true">
      <Index rank={rank} suit={suit} />
      <g className="card-art-main">
        {front.layout === 'simple' && <Suit suit={suit} x={67} y={107} size={52} />}
        {front.layout === 'pips' && <Pips rank={rank} suit={suit} />}
        {front.layout === 'filled' && <text x="93" y="128" textAnchor="end" className="card-art-big">{cornerOf(rank)}</text>}
      </g>
    </svg>
  );
}
