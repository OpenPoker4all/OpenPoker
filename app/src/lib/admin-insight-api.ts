// SPDX-License-Identifier: AGPL-3.0-only
// Admin console: messages to many players (server/broadcasts.js) and the numbers (server/analytics-read.js).
import { req } from './admin-owner-api';
import type { Audience } from './campaigns-api';

export type MessageDraft = { id?: number; title: string; texts: Record<string, string>; audience: Audience; audience_days: number; audience_players: string };
export type SentMessage = MessageDraft & {
  id: number; status: 'draft' | 'scheduled' | 'sending' | 'sent' | 'stopped'; send_at: string | null; finished_at: string | null; created_by: string; delivered: number; read: number;
};
export type Totals = { joined: number; players: number; hands: number };
export type AnalyticsDay = Totals & { day: string };
export type Cohort = { week: string; joined: number; first: number | null; second: number | null; fourth: number | null };
export type Analytics = { days: number; series: AnalyticsDay[]; now: Totals; before: Totals; cohorts: Cohort[]; guests: number; checkouts: number; purchases: number; renewals: number };

const MESSAGES = '/api/admin/messages';
const post = <T = { ok: true }>(path: string, body: unknown = {}) => req<T>(path, { method: 'POST', body: JSON.stringify(body) });
export const adminMessagesApi = {
  list: () => req<{ messages: SentMessage[] }>(MESSAGES),
  save: (draft: MessageDraft) => post<{ ok: true; id: number }>(MESSAGES, draft),
  remove: (id: number) => post(MESSAGES, { id, delete: true }),
  preview: (draft: MessageDraft) => post<{ players: number }>(`${MESSAGES}/preview`, draft),
  send: (id: number, sendAt: string | null) => post(`${MESSAGES}/${id}/send`, { send_at: sendAt }),
  stop: (id: number) => post(`${MESSAGES}/${id}/stop`),
};
export const readAnalytics = (days: number) => req<Analytics>(`/api/admin/analytics?days=${days}`);
