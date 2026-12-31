import { controlFetch } from './controlFetch';
import { getToken } from './api';
import type { EcosystemSnapshot } from './marketplace-api';

export type BillingMode = 'off' | 'enforce';
export type ManualFundingConfig = {
  enabled: boolean; links: Array<{ amount_cents: number; url: string }>;
  merchant_display?: string; settlement_account_display?: string; assets?: string[];
};
export type OrganizerBillingConfig = { mode: BillingMode; chip_mode: BillingMode; tariffs: OrganizerTariffs; checkout_enabled: false; manual_funding: ManualFundingConfig;
  ecosystem_tariffs?: EcosystemSnapshot['tariffs']; organizer_free_week?: { days: number; limit: number; remaining: number } };
export type OrganizerTariffs = {
  membership: number; cash_setup: number; cash_hour: number; cash_start?: number;
  tournament_setup: number; spin_setup: number; reschedule: number;
  cash_hour_tiers: Array<{ through: number | null; cents: number }>;
};
export type BillingMembership = { active: boolean; expires_at: string | null };
export type BillingLedgerEntry = {
  id: number; kind: string; amount_cents: number; reference: string; resource_id: string | null;
  metadata: string; created_at: string;
};
export type BillingTable = {
  id: string; name: string; game: string; sb?: number; bb?: number;
  min_buyin: number; max_buyin?: number; seats: number; occupied: number; spinRound?: { id: string; state: string; max_reserve?: number; outcome: string | null } | null;
  chip_economy: number; rakePercent: number; rakeCap: number;
  session?: { active: number | boolean; paid_until: string } | null;
  schedule?: { start_at: string; started_at: string | null } | null;
};
export type BillingTournament = { id: string; name: string; start_at: string; status: string; format: string; mode: string; buyin: number; fee: number; starting_stack: number; blind_speed: number; late_reg: number; max_players: number; entrants: number; bounty: number; chip_economy: number; podium?: Array<{ place: number; nick: string; payout: number }> };
/** An event whose player fees may be more than the credits left when it starts. */
export type EntrantFeeOutlook = { id: string; name: string; start_at: string; entrants: number; fee_cents: number; short_cents: number };
export type OrganizerFreeWeekStatus = { days: number; limit: number; remaining: number; available: boolean; used: boolean; active: boolean; started_at: string | null; expires_at: string | null };
export type OrganizerBillingAccount = {
  owner_waiver?: boolean;
  mode: BillingMode; balance_cents: number; fee_credit_cents: number;
  cash_usage: { paid_hours: number; next_hour: number; next_hour_cents: number };
  cash_tier?: { paid_hours: number; next_hour: number; next_hour_cents: number; floor_cents: number; at_floor: boolean; hours_until_next_discount: number | null; next_discount_cents: number | null };
  organizer_auto_renew: boolean;
  memberships: { organizer: BillingMembership; contributor: BillingMembership };
  organizer_free_week?: OrganizerFreeWeekStatus;
  casino: { ownerId: number; slug: string; url: string; previewPath: string; marketplacePath: '/marketplace' } | null;
  ledger: BillingLedgerEntry[]; tables: BillingTable[]; tournaments: BillingTournament[]; entrant_fees?: EntrantFeeOutlook[];
};
export type ServiceCreditRefund = {
  request_id: string; user_id: number; original_reference: string; amount_cents: number;
  status: string; external_reference: string | null; reason: string; created_at?: string; updated_at?: string;
};

/** Sent only when set: an action confirmed with its fee stays the request it always was. */
export const freeOnly = (freeWeekOnly?: boolean) => (freeWeekOnly ? { freeWeekOnly: true as const } : {});

async function request<T>(path = '', body?: unknown, root = '/api/marketplace/billing'): Promise<T> {
  const token = getToken();
  const response = await controlFetch(`${root}${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.error || data.message || `Cererea nu a reușit (${response.status}).`), { status: response.status, code: data.code });
  return data as T;
}

export type WalletPage = {
  balance_cents:number; more:boolean;
  entries:Array<Pick<BillingLedgerEntry,'id'|'kind'|'amount_cents'|'created_at'> & {role:string|null}>;
};
export type PromoAudience = 'organizer' | 'creator' | 'both';
export type CreditPromo = { code:string; audience:PromoAudience; amount_cents:number; claim_limit:number; claimed:number; expires_at:string; stopped_at:string|null };
export type WelcomeCoupon = {role:'organizer'|'contributor';amount_cents:number;expires_at:string};
const promoAdmin = '/api/admin/marketplace/billing/promotions';
export const organizerBillingApi = {
  promotions: () => request<{promotions:CreditPromo[]}>('',undefined,promoAdmin),
  createPromo: (body:{code:string;audience:PromoAudience;amountCents:number;limit:number;expiresAt:string}) => request('',body,promoAdmin),
  stopPromo: (code:string) => request('/stop',{code},promoAdmin),
  claimPromo: (code:string) => request<{amountCents:number}>('/promotions/claim',{code}),
  welcome: () => request<{coupons:WelcomeCoupon[]}>('/welcome'),
  claimWelcome: (role:WelcomeCoupon['role']) => request<{amountCents:number}>('/welcome',{role}),
  wallet: (before?:number) => request<WalletPage>('/wallet' + (before ? '?before=' + before : '')),
  config: () => request<OrganizerBillingConfig>(),
  mine: () => request<OrganizerBillingAccount>('/me'),
  autoRenew: (enabled: boolean, priceCents: number) => request('/auto-renew', { enabled, priceCents }),
  subscribe: (role: 'organizer' | 'contributor', idempotencyKey: string) => request('/subscribe', { role, idempotencyKey }),
  startFreeWeek: () => request<OrganizerFreeWeekStatus>('/free-week', {}),
  startCash: (id: string, idempotencyKey: string, freeWeekOnly = false) => request(`/cash/${encodeURIComponent(id)}/start`, { idempotencyKey, ...freeOnly(freeWeekOnly) }),
  stopCash: (id: string) => request(`/cash/${encodeURIComponent(id)}/stop`, {}),
  editCashTable: (id: string, body: { name?: string; sb?: number; bb?: number; min_buyin?: number; max_buyin?: number; seats?: number; rakePercent?: number; rakeCap?: number; bombPot?: boolean; idempotencyKey: string }, freeWeekOnly = false) =>
    request<{ ok: true; oldTableId: string; id: string; table: BillingTable }>(`/cash/${encodeURIComponent(id)}/edit`, { ...body, ...freeOnly(freeWeekOnly) }),
  setCashRake: (id: string, rakePercent: number, rakeCap: number) => request(`/cash/${encodeURIComponent(id)}/rake`, { rakePercent, rakeCap }),
  setSpinRake: (id: string, rakePercent: number) => request(`/spin/${encodeURIComponent(id)}/rake`, { rakePercent }),
  reschedule: (kind: 'spin' | 'tournament', id: string, startAt: string, idempotencyKey: string, freeWeekOnly = false) => request(`/${kind}/${encodeURIComponent(id)}/reschedule`, { startAt, idempotencyKey, ...freeOnly(freeWeekOnly) }),
  credit: (userId: number, amountCents: number, reference: string, transactionId: string) => request('', { userId, amountCents, reference, transactionId }, '/api/admin/marketplace/billing/credits'),
  refunds: () => request<{ refunds: ServiceCreditRefund[] }>('', undefined, '/api/admin/marketplace/billing/refunds'),
  reserveRefund: (body: { userId: number; originalReference: string; amountCents: number; requestId: string; reason: string }) => request('', body, '/api/admin/marketplace/billing/refunds'),
  markRefundPaid: (requestId: string, externalReference: string) => request(`/${encodeURIComponent(requestId)}/paid`, { externalReference }, '/api/admin/marketplace/billing/refunds'),
  cancelRefund: (requestId: string, reason: string) => request(`/${encodeURIComponent(requestId)}/cancel`, { reason }, '/api/admin/marketplace/billing/refunds'),
};
