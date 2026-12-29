import React from 'react';
import { CardArt } from './CardArt';
import { cardFrontOf } from './cardFronts';

const SUIT: Record<string, string> = { s: '♠', h: '♥', d: '♦', c: '♣' };

export function PlayingCard({ card, size = 'normal', dim = false, dealt = false, flip = false, style, className = '' }: {
  card: string;
  /** Extra state classes, e.g. the showdown best-five focus. */
  className?: string;
  size?: 'normal' | 'mini';
  dim?: boolean;
  dealt?: boolean;
  flip?: boolean;
  style?: React.CSSProperties;
}) {
  if (!card || card === '??') {
    return <div style={style} className={'pcard back' + (size === 'mini' ? ' mini' : '') + (dealt ? ' dealt' : '') + (className ? ' ' + className : '')} />;
  }
  const rank = card[0] === 'T' ? '10' : card[0];
  const suit = card[1];
  const red = suit === 'h' || suit === 'd';
  const front = typeof localStorage !== 'undefined' ? (localStorage.getItem('ggpoker.cardFront') || 'official') : 'official';
  const art = cardFrontOf(front);
  return (
    <div style={style} aria-label={`${rank} of ${SUIT[suit]}`} className={`pcard s-${suit}${red ? ' red' : ''}${size === 'mini' ? ' mini' : ''}${dim ? ' dim' : ''}${dealt ? ' dealt' : ''}${flip ? ' flip' : ''}${art ? ` art-face art-${front}${art.four ? ' art-four' : ''}` : ''}${className ? ' ' + className : ''}`}>
      {art ? <CardArt card={card} front={art} /> : (
        <>
          <span className="rank">{rank}</span>
          <span className="suit">{SUIT[suit]}</span>
          <span className="big-suit">{SUIT[suit]}</span>
        </>
      )}
    </div>
  );
}
