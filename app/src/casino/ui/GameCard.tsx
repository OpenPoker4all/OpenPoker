import React, { useState } from 'react';
import { PlayingCard } from '../../components/Card';
import { CARD } from '../logic/cards';

const RANKS: Readonly<Record<string, string>> = Object.freeze({ A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' });
const SUITS: Readonly<Record<string, string>> = Object.freeze({ s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' });
const spoken = (card: string): string => { const rank = card.slice(0, -1); return `${RANKS[rank] ?? rank} of ${SUITS[card.slice(-1)] ?? ''}`; };

const PACE = Object.freeze({ '--slide': `${CARD.slide}ms`, '--flip': `${CARD.flip}ms`, '--open-at': `${CARD.openAt}ms` }) as React.CSSProperties;

/** A card that slides in from the shoe and turns over in 3D. It uses the player's own card design. */
export function GameCard({ card, faceUp = true, won, dim }: { card: string; faceUp?: boolean; won?: boolean; dim?: boolean }) {
  const up = faceUp && !!card && card !== '??';
  const [dealtOpen] = useState(up); // it turns as it lands; a card already on the table turns at once
  return (
    <span className={'cg-card' + (up ? ' is-up' : '') + (dealtOpen ? ' is-dealt-open' : '') + (won ? ' is-won' : '') + (dim ? ' is-dim' : '')} style={PACE} role="img" aria-label={up ? spoken(card) : 'Face-down card'}>
      <span className="cg-card-turn">
        <span className="cg-card-back"><PlayingCard card="??" /></span>
        <span className="cg-card-front">{up && <PlayingCard card={card} />}</span>
      </span>
    </span>
  );
}
