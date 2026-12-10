import type { Toast } from './store';

/** Sent by the server the moment a Daily Leaderboard prize is paid. */
export type PrizeEvent = { type: 'daily_leaderboard_prize'; amount: number; title: string; body: string };

export function isPrizeEvent(d: unknown): d is PrizeEvent {
  const e = d as Partial<PrizeEvent> | null;
  return !!e && e.type === 'daily_leaderboard_prize' && typeof e.amount === 'number' && typeof e.title === 'string' && typeof e.body === 'string';
}

export function prizeToast(evt: PrizeEvent): Omit<Toast, 'id'> {
  return { kind: 'reward', title: evt.title, body: evt.body, link: '/cashier' };
}
