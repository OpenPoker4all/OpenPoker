import React, { useState } from 'react';
import { cardPlaces } from '../logic/cardFace';
import { CARD } from '../logic/cards';
import { CardFace } from './CardFace';

const RANKS: Readonly<Record<string, string>> = Object.freeze({ A: 'Ace', K: 'King', Q: 'Queen', J: 'Jack', T: '10' });
const SUITS: Readonly<Record<string, string>> = Object.freeze({ s: 'spades', h: 'hearts', d: 'diamonds', c: 'clubs' });
const spoken = (card: string): string => { const rank = card.slice(0, -1); return `${RANKS[rank] ?? rank} of ${SUITS[card.slice(-1)] ?? ''}`; };

const PACE = Object.freeze({ '--slide': `${CARD.slide}ms`, '--flip': `${CARD.flip}ms`, '--open-at': `${CARD.openAt}ms` }) as React.CSSProperties;

/** A card that slides in from the shoe and turns over in 3D. */
function GameCard({ card, faceUp = true, dim }: { card: string; faceUp?: boolean; dim?: boolean }) {
  const up = faceUp && !!card && card !== '??';
  const [dealtOpen] = useState(up); // it turns as it lands; a card already on the table turns at once
  return (
    <span className={'cg-card' + (up ? ' is-up' : '') + (dealtOpen ? ' is-dealt-open' : '') + (dim ? ' is-dim' : '')} style={PACE} role="img" aria-label={up ? spoken(card) : 'Face-down card'}>
      <span className="cg-card-turn">
        <span className="cg-card-back" />
        <span className="cg-card-front">{up && <CardFace card={card} />}</span>
      </span>
    </span>
  );
}

/** The cards of one hand. Every card has its own place, so a new card never pushes the table around. */
export function CardRow({ cards, slots, isOpen = () => true, dim }: { cards: readonly string[]; slots: number; isOpen?: (index: number) => boolean; dim?: boolean }) {
  const places = cardPlaces(cards.length, slots);
  return (
    <div className="cg-cards" style={{ '--gaps': Math.max(places - 1, 1), '--last': places - 1 } as React.CSSProperties}>
      {Array.from({ length: places }, (_, i) => (
        <span key={i} className="cg-place" style={{ '--i': i } as React.CSSProperties}>
          {i < slots && <span className="cg-card-slot" />}
          {!!cards[i] && <GameCard card={cards[i]} faceUp={isOpen(i)} dim={dim} />}
        </span>
      ))}
    </div>
  );
}
