import { useEffect, useState } from 'react';
import { pause } from './useCasino';

/** The cards whose faces the player has already seen turn, so a total never gives the next card away. */
export function useSeenCards(cards: readonly string[], ms: number): readonly string[] {
  const [seen, setSeen] = useState(cards);
  useEffect(() => {
    if (!cards.length) { setSeen(cards); return undefined; }
    let current = true;
    void pause(ms).then(() => { if (current) setSeen(cards); });
    return () => { current = false; };
  }, [cards, ms]);
  return cards.length ? seen : cards;
}
