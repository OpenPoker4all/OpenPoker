// SPDX-License-Identifier: AGPL-3.0-only
import { getToken } from './api';

/** One request to buy, or offer to sell back. The price is the one it was made at. */
export type DiamondDeal = { id: string; organizerId: number; organizerName: string; userId: number; userName: string; quantity: number; priceCashChips: number; totalCashChips: number; state: 'requested' | 'approved' | 'rejected' | 'cancelled' };
export type DiamondOffer = { organizerId: number; organizerName: string; priceCashChips: number; buybackPriceCashChips: number | null };
export type DiamondMovement = { id: number; kind: 'stock_purchase' | 'sale' | 'buyback'; quantity: number; cashChips: number; userName: string; createdAt: string };
export type DiamondAccount = {
  enabled: boolean;
  stockCostCashChips: number;
  /** What Diamonds can be used for today; the server owns the text. */
  useNotice: string;
  organizer: { stock: number; suggestedPriceCashChips: number | null; plugin: { added: boolean; terms: { version: string; text: string; accepted: boolean } }; history: DiamondMovement[] } | null;
  offers: DiamondOffer[];
  balances: Array<{ organizerId: number; organizerName: string; balance: number; clubSlug: string | null }>;
  requests: DiamondDeal[];
  buybacks: DiamondDeal[];
};

export async function diamondRequest<T>(path: string, body?: object): Promise<T> {
  const response = await fetch('/api/marketplace/diamonds' + path, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${getToken()}`, ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'The Diamond request could not be completed.');
  return data;
}
export const loadDiamondAccount = () => diamondRequest<DiamondAccount>('/me');
