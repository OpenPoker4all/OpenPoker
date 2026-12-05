type BonusCard = { v: number; s: string };
export function flipBonusMultiplier(cards: BonusCard[]): 0 | 2 | 3 | 4;
export function flipBonus(cards: BonusCard[], purchasedStack: number): number;
