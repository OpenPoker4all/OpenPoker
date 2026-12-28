// SPDX-License-Identifier: AGPL-3.0-only
// Admin console: daily close, approvals, fair play and sanctions (server/daily-close.js, control-approvals.js, fair-play.js, sanctions.js).
import { req } from './admin-owner-api';
import type { StaffRole } from './api';

export type Wallet = 'balance' | 'tickets' | 'gems';
export type CloseTotals = Record<Wallet, { opening: number; moved: number; starting: number; gap: number; closing: number }>;
export type CloseSummary = {
  id: number | null; day: string; from_at: string | null; closed_at: string; status: 'start' | 'balanced' | 'difference';
  note: string | null; note_by?: string | null; note_at?: string | null; totals: CloseTotals; gapCount: number; newBookGaps: number;
};
export type DailyClose = CloseSummary & {
  kinds: { wallet: Wallet; kind: string; count: number; received: number; paid: number }[];
  gaps: { userId: number; nick: string; wallet: Wallet; expected: number; actual: number; gap: number }[];
  books: { book: string; accounts: number; held: number; gaps: { owner: number; account: string; held: number; recorded: number }[] }[];
};

export type ApprovalCurrency = 'USD' | 'TICKET' | 'GEM';
export type Approvals = {
  on: boolean; offAt: string | null; administrators: number; aboveChips: number; dailyChips: number;
  requests: { id: number; asked_by: string; answered_by: string | null; is_mine: boolean; currency: ApprovalCurrency; amount: number; reason: string; created_at: string; status: 'open' | 'approved' | 'refused' | 'expired' }[];
};

export type Sanction = {
  id: number; user_id: number; nick: string; login: string; kind: 'warning' | 'ban'; reason: string; message: string; case_id: number | null;
  created_by: string; created_at: string; ends_at: string | null; lifted_at: string | null; lifted_by: string | null;
  appeal: string | null; appeal_at: string | null; appeal_status: 'open' | 'accepted' | 'refused' | 'ended' | null; appeal_answer: string | null;
};
export type SanctionAction = 'warn' | 'ban' | 'unban';

export type SignalFacts = {
  from?: number | string; to?: number | string; blinds?: number; share?: number; hands: number; paidThenFolded?: number; tables?: number;
  hours?: number; sameConnection?: boolean; evidence?: { hand: string; from: number; blinds: number }[];
};
export type FairSignal = { id: number; kind: 'chip_flow' | 'always_together' | 'long_play'; user_a: number; user_b: number; strength: number; facts: SignalFacts; first_at: string; last_at: string; status: 'open' | 'cleared' | 'case' };
export type Decision = 'no_action' | 'warned' | 'banned' | 'other';
export type FairCase = { id: number; title: string; status: 'open' | 'closed'; created_by: string; created_at: string; closed_by: string | null; closed_at: string | null; decision: Decision | null; summary: string | null };
export type CaseItem = {
  id: number; kind: 'player' | 'hand' | 'report' | 'signal' | 'note'; ref: string; text: string; added_by: string; added_at: string;
  report?: { reporter_id: number; target_id: number; reason: string; detail: string | null } | null; signal?: FairSignal | null;
};
export type StaffMember = {
  id: number; login: string; nick: string; role: StaffRole; banned: boolean; given_by: string | null; given_at: string | null; until: string | null;
  reviewed_by: string | null; reviewed_at: string | null; last_action: string | null; isReviewDue: boolean;
};
export type Names = Record<string, string>;
export type FairPlayOverview = { lastScan: { at: string; hands: number } | null; signals: FairSignal[]; cases: (FairCase & { items: number; players: number[] })[]; appeals: Sanction[]; names: Names };
export type CaseDetails = { case: FairCase; items: CaseItem[]; sanctions: Sanction[]; names: Names };
export type NewCase = { title: string; players?: number[]; signalId?: number; reportId?: number; handId?: string };

const FAIR = '/api/admin/fair-play';
const post = <T = { ok: true }>(path: string, body: unknown = {}) => req<T>(path, { method: 'POST', body: JSON.stringify(body) });

export const adminControlApi = {
  closes: (before?: number) => req<{ closes: CloseSummary[]; hasMore: boolean }>(`/api/admin/closes${before ? `?before=${before}` : ''}`),
  close: (id: number | 'now') => req<{ close: DailyClose }>(`/api/admin/closes/${encodeURIComponent(id)}`),
  explainClose: (id: number, note: string) => post(`/api/admin/closes/${encodeURIComponent(id)}/explain`, { note }),
  staff: () => req<{ staff: StaffMember[]; reviewEveryDays: number }>('/api/admin/staff'),
  reviewStaff: (id: number) => post(`/api/admin/staff/${encodeURIComponent(id)}/review`),
  setStaff: (id: number, role: StaffRole | null, days?: number | null) => post(`/api/admin/users/${encodeURIComponent(id)}`, { action: 'set_staff', role, days }),
  approvals: () => req<Approvals>('/api/admin/approvals'),
  setApprovals: (on: boolean) => post('/api/admin/approvals/setting', { on }),
  askApproval: (body: { currency: ApprovalCurrency; amount: number; reason: string }) => post('/api/admin/approvals', body),
  answerApproval: (id: number, isApproved: boolean) => post(`/api/admin/approvals/${encodeURIComponent(id)}/${isApproved ? 'approve' : 'refuse'}`),
  sanctions: (userId: number) => req<{ sanctions: Sanction[]; banned: boolean }>(`/api/admin/users/${encodeURIComponent(userId)}/sanctions`),
  sanction: (userId: number, body: { action: SanctionAction; reason: string; message?: string; days?: number; caseId?: number }) => post(`/api/admin/users/${encodeURIComponent(userId)}`, body),
  answerAppeal: (id: number, accept: boolean, answer: string) => post(`/api/admin/sanctions/${encodeURIComponent(id)}/appeal`, { accept, answer }),
  fairPlay: () => req<FairPlayOverview>(FAIR),
  scan: () => post(`${FAIR}/scan`),
  clearSignal: (id: number) => post(`${FAIR}/signals/${encodeURIComponent(id)}/clear`),
  openCase: (body: NewCase) => post<{ ok: true; id: number }>(`${FAIR}/cases`, body),
  case: (id: number) => req<CaseDetails>(`${FAIR}/cases/${encodeURIComponent(id)}`),
  addToCase: (id: number, item: { kind: 'note' | 'player' | 'hand'; ref?: string; text?: string }) => post(`${FAIR}/cases/${encodeURIComponent(id)}/items`, item),
  closeCase: (id: number, decision: Decision, summary: string) => post(`${FAIR}/cases/${encodeURIComponent(id)}/close`, { decision, summary }),
  reopenCase: (id: number, summary: string) => post(`${FAIR}/cases/${encodeURIComponent(id)}/reopen`, { summary }),
};
