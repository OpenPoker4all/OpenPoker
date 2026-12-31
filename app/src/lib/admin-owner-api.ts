import { getToken } from './api';
import { controlFetch } from './controlFetch';
import { appLocale } from './appLocale';

export function usd(cents: number): string {
  return new Intl.NumberFormat(appLocale(), { style: 'currency', currency: 'USD' }).format((Number(cents) || 0) / 100);
}

export function fmtLocalDate(value?: string | null): string {
  if (!value) return '—';
  const iso = value.includes('T') ? value : `${value.replace(' ', 'T')}Z`;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(value) : new Intl.DateTimeFormat(appLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(d);
}

export async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = { ...(options.headers as Record<string, string>) };
  if (options.body && !headers['content-type']) headers['content-type'] = 'application/json';
  const token = getToken();
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await controlFetch(path, { ...options, headers });
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    (err as any).status = res.status;
    throw err;
  }
  return data as T;
}

/** Waiting counts; null means the count could not be read. */
export type AdminAttention = {
  checkedAt: string;
  openReports: number | null;
  pendingMarketplaceRequests: number | null;
  pendingCreatorSubmissions: number | null;
  pendingPublishers: number | null;
  paymentReviewOrders: number | null;
  clubRefundReviewOrders: number | null;
  clubPaymentReviews: number | null;
  stuckFlowsTotal: number | null;
  erroredNervixPayConnections: number | null;
  activeBlackjackHands: number | null;
  activeCrashRounds: number | null;
  sundayCrownSeriesCount: number | null;
  activeOrganizers: number | null;
  activeCreators: number | null;
  pendingClubMembers: number | null;
  openSupportRequests: number | null;
  finishedCampaigns: number | null;
  unexplainedCloses?: number | null;
  openApprovals?: number | null;
  openAppeals?: number | null;
  fairPlaySignals?: number | null;
  staffReviews?: number | null;
  clubsEnding?: number | null;
};

/** A Help & Support request as staff see it. */
export type AdminSupportRequest = {
  id: number; user_id: number; nick: string | null; login: string | null; subject: string; body: string;
  status: 'open' | 'answered' | 'closed'; created_at: string; answered_at: string | null; closed_at: string | null; closed_by: string | null;
};

export type NervixPayRuntimeConfig = {
  marketplace_auto_checkout: boolean;
  nervixpay_marketplace_merchant_id: string;
  nervixpay_receipt_merchant: string;
  nervixpay_default_network: 'polygon' | 'bnb' | 'base' | 'arbitrum';
  nervixpay_default_token: 'USDC' | 'USDT';
  nervixpay_manual_funding_enabled: boolean;
  nervixpay_funding_merchant: string;
  nervixpay_funding_account: string;
  nervixpay_funding_link_1000: string;
  nervixpay_funding_link_2500: string;
  nervixpay_funding_link_5000: string;
};

/** Money received for a club order that could not be applied to it. */
export type ClubPaymentReview = {
  provider_order_id: string; order_id: string; transaction_id: string; network: string; token: string; amount_base_units: string;
  received_cents: number | null; fee_cents: number; problem: 'second_payment' | 'wrong_payment'; paid_at: string;
  user_id: number; buyer_nick: string | null; buyer_login: string | null; club_name: string | null;
  resolution: 'refunded' | 'dismissed' | null; reference: string | null; reason: string | null; resolved_at: string | null;
};

export type UnmatchedMarketplacePayment = {
  id: number; found_at: string; order_id: string; payment_id: string; transaction_id: string; network: string | null; token: string | null;
  amount_base_units: string; paid_at: string | null; problem: 'second_payment' | 'wrong_payment' | 'seen_late'; received_cents: number | null;
  product_id: string | null; price_cents: number | null; buyer_login: string | null; creator_name: string | null;
};

export type NervixPayOverview = {
  runtimeConfig: NervixPayRuntimeConfig;
  secretsStatus: {
    connectionKeyConfigured: boolean;
    webhookSecretConfigured: boolean;
    merchantSecretsCount: number;
    clubTokenConfigured: boolean;
    clubMerchantConfigured: boolean;
    clubEntryPublisherId: string | null;
    organizerLegacyCount: number;
  };
  connections: any[];
  marketplaceOrders: any[];
  clubEntryOrders: any[];
  clubPaymentReviews: ClubPaymentReview[];
  unmatchedMarketplacePayments: UnmatchedMarketplacePayment[];
  webhookReceipts: any[];
  commerceEvents: any[];
  orderCounts: {
    marketplacePaymentReview: number;
    marketplaceAwaitingPayment: number;
    clubRefundRequired: number;
    clubPending: number;
    clubPaymentReview: number;
  };
  adminConnection: any;
};

export type CasinoGameConfig = { enabled: boolean; minBet: number; maxBet: number };
export type CasinoConfig = {
  enabled: boolean;
  maintenanceMessage: string;
  games: Record<string, CasinoGameConfig>;
  disabledSlots: string[];
  disabledSlotPlugins: string[];
};

export const adminOwnerApi = {
  attention: () => req<AdminAttention>('/api/admin/attention'),

  // Organizers
  organizers: (q = '', status = 'all') =>
    req<{ organizers: any[] }>(`/api/admin/organizers?${new URLSearchParams({ ...(q ? { q } : {}), ...(status !== 'all' ? { status } : {}) })}`),
  organizerDetail: (id: number) => req<any>(`/api/admin/organizers/${encodeURIComponent(id)}`),
  organizerMembership: (id: number, body: { action: 'grant' | 'extend' | 'suspend' | 'disable_autorenew'; days?: number; reason: string }) =>
    req<any>(`/api/admin/organizers/${encodeURIComponent(id)}/membership`, { method: 'POST', body: JSON.stringify(body) }),
  organizerClubUpdate: (id: number, body: { name?: string; description?: string; entryFeeCents?: number; chipUnit?: string; chipUnitNote?: string; slug?: string; reason: string }) =>
    req<any>(`/api/admin/organizers/${encodeURIComponent(id)}/club`, { method: 'POST', body: JSON.stringify(body) }),
  organizerMemberDecision: (id: number, userId: number, body: { decision: 'approve' | 'reject' | 'remove'; reason: string }) =>
    req<any>(`/api/admin/organizers/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, { method: 'POST', body: JSON.stringify(body) }),
  organizerSundayCrown: (id: number, body: { enabled: boolean; firstSunday?: string; publishNow?: boolean; reason: string }) =>
    req<any>(`/api/admin/organizers/${encodeURIComponent(id)}/sunday-crown`, { method: 'POST', body: JSON.stringify(body) }),

  // Creators
  creators: (q = '', status = 'all') =>
    req<{ creators: any[] }>(`/api/admin/creators?${new URLSearchParams({ ...(q ? { q } : {}), ...(status !== 'all' ? { status } : {}) })}`),
  creatorDetail: (id: number) => req<any>(`/api/admin/creators/${encodeURIComponent(id)}`),
  creatorMembership: (id: number, body: { action: 'grant' | 'extend' | 'suspend'; days?: number; reason: string }) =>
    req<any>(`/api/admin/creators/${encodeURIComponent(id)}/membership`, { method: 'POST', body: JSON.stringify(body) }),
  creatorPublisherUpdate: (id: number, body: { displayName?: string; kind?: 'individual' | 'company'; nervixpayMerchantId?: string; status?: 'approved' | 'suspended' | 'rejected' | 'pending'; reason: string }) =>
    req<any>(`/api/admin/creators/${encodeURIComponent(id)}/publisher`, { method: 'POST', body: JSON.stringify(body) }),
  creatorOfferRevoke: (id: number, productId: string, reason: string) =>
    req<any>(`/api/admin/creators/${encodeURIComponent(id)}/offers/${encodeURIComponent(productId)}/revoke`, { method: 'POST', body: JSON.stringify({ reason }) }),

  // NervixPay
  nervixPayOverview: (clubSearch = '') => req<NervixPayOverview>(`/api/admin/nervixpay/overview${clubSearch ? `?club_search=${encodeURIComponent(clubSearch)}` : ''}`),
  nervixPaySaveSettings: (body: Partial<NervixPayRuntimeConfig>) =>
    req<{ ok: boolean; runtimeConfig: NervixPayRuntimeConfig }>('/api/admin/nervixpay/settings', { method: 'POST', body: JSON.stringify(body) }),
  nervixPayHealth: () => req<any>('/api/admin/nervixpay/health', { method: 'POST', body: '{}' }),
  nervixPayReconcile: () => req<any>('/api/admin/nervixpay/reconcile', { method: 'POST', body: '{}' }),
  nervixPayDisconnect: (userId: number, reason: string) =>
    req<any>(`/api/admin/nervixpay/connections/${encodeURIComponent(userId)}/disconnect`, { method: 'POST', body: JSON.stringify({ reason }) }),
  nervixPayRefundClubOrder: (orderId: string, body: { amountCents: number; reference: string; reason: string; sent: boolean }) =>
    req<any>(`/api/admin/nervixpay/club-orders/${encodeURIComponent(orderId)}/refund`, { method: 'POST', body: JSON.stringify(body) }),
  nervixPayReviewClubPayment: (paymentId: string, body: { resolution: 'refunded' | 'dismissed'; reference?: string; reason: string; sent?: boolean }) =>
    req<any>(`/api/admin/nervixpay/club-payments/${encodeURIComponent(paymentId)}/resolve`, { method: 'POST', body: JSON.stringify(body) }),
  nervixPayResolveClubOrder: (orderId: string, body: { resolution: 'mark_refunded' | 'approve_membership'; reference: string; reason: string }) =>
    req<any>(`/api/admin/nervixpay/club-orders/${encodeURIComponent(orderId)}/resolve-review`, { method: 'POST', body: JSON.stringify(body) }),

  // Casino & Gamingo
  casinoOverview: () => req<any>('/api/admin/casino/overview'),
  casinoSaveConfig: (body: Partial<CasinoConfig>) =>
    req<{ ok: boolean; config: CasinoConfig }>('/api/admin/casino/config', { method: 'POST', body: JSON.stringify(body) }),
  casinoClearBlackjack: (userId: number, body: { refund: boolean; reason: string }) =>
    req<any>(`/api/admin/casino/blackjack/${encodeURIComponent(userId)}/clear`, { method: 'POST', body: JSON.stringify(body) }),
  casinoClearCrash: (roundId: string, body: { refund: boolean; reason: string }) =>
    req<any>(`/api/admin/casino/crash/${encodeURIComponent(roundId)}/clear`, { method: 'POST', body: JSON.stringify(body) }),
  casinoVerifySlotPluginRtp: (slug: string) =>
    req<any>(`/api/admin/casino/slot-plugins/${encodeURIComponent(slug)}/verify-rtp`, { method: 'POST', body: '{}' }),
  casinoGamingoAction: (body: { platformDemoEnabled?: boolean; organizerFunInstalled?: boolean; probeCatalog?: boolean }) =>
    req<any>('/api/admin/casino/gamingo', { method: 'POST', body: JSON.stringify(body) }),

  // Player 360 Support
  userDetails: (id: number) => req<any>(`/api/admin/users/${encodeURIComponent(id)}/details`),
  userTickets: (id: number, body: { action: 'grant' | 'revoke'; kind?: 'value' | 'seat'; value?: number; targetTournamentId?: string; expiresAt?: string; ticketId?: number; reason: string }) =>
    req<any>(`/api/admin/users/${encodeURIComponent(id)}/tickets`, { method: 'POST', body: JSON.stringify(body) }),
  userMessage: (id: number, message: string) =>
    req<any>(`/api/admin/users/${encodeURIComponent(id)}/message`, { method: 'POST', body: JSON.stringify({ message }) }),

  // Help & Support requests
  // One page of the queue; `after` is the nextAfter of the page before.
  supportRequests: (after?: string) =>
    req<{ requests: AdminSupportRequest[]; openCount: number; nextAfter: string | null }>(`/api/admin/support${after ? `?after=${encodeURIComponent(after)}` : ''}`),
  // replyKey makes a retry of the same reply safe: the server sends it once.
  supportReply: (id: number, message: string, replyKey: string) =>
    req<{ ok: true; messageId: number; repeated?: boolean }>(`/api/admin/support/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ action: 'reply', message, replyKey }) }),
  supportClose: (id: number) =>
    req<{ ok: true }>(`/api/admin/support/${encodeURIComponent(id)}`, { method: 'POST', body: JSON.stringify({ action: 'close' }) }),

  // Live Cash Table & Tournament Rescue
  tableLive: (id: string) => req<any>(`/api/admin/tables/${encodeURIComponent(id)}/live`),
  tableKick: (id: string, userId: number | string, reason: string) =>
    req<any>(`/api/admin/live/${encodeURIComponent(id)}/kick`, { method: 'POST', body: JSON.stringify({ userId, reason }) }),
  tableAnnounce: (id: string, message: string) =>
    req<any>(`/api/admin/live/${encodeURIComponent(id)}/announce`, { method: 'POST', body: JSON.stringify({ message }) }),

  tournamentControl: (id: string) => req<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/control`),
  tournamentPause: (id: string, reason: string) =>
    req<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/pause`, { method: 'POST', body: JSON.stringify({ reason }) }),
  tournamentResume: (id: string) =>
    req<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/resume`, { method: 'POST', body: '{}' }),
  tournamentAnnounce: (id: string, message: string) =>
    req<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/announce`, { method: 'POST', body: JSON.stringify({ message }) }),
  tournamentUnregister: (id: string, userId: number, reason: string) =>
    req<any>(`/api/admin/tournaments/${encodeURIComponent(id)}/unregister`, { method: 'POST', body: JSON.stringify({ userId, reason }) }),

  sundayCrownOverview: () => req<{ series: any[]; events: any[] }>('/api/admin/sunday-crown'),
  sundayCrownPublish: () => req<{ ok: boolean }>('/api/admin/sunday-crown/publish', { method: 'POST', body: '{}' }),

  // Stuck Flow Resolution
  stuckResolveBuyback: (id: string, resolution: 'confirm_paid' | 'return_to_requester', reason: string) =>
    req<any>(`/api/admin/marketplace/chips/buybacks/${encodeURIComponent(id)}/resolve`, { method: 'POST', body: JSON.stringify({ resolution, reason }) }),
  stuckInspectTournament: (id: string) =>
    req<any>(`/api/admin/marketplace/chips/tournaments/${encodeURIComponent(id)}`),
  stuckResolveTournament: (id: string, awards: any[], reason: string) =>
    req<any>(`/api/admin/marketplace/chips/tournaments/${encodeURIComponent(id)}/resolve`, { method: 'POST', body: JSON.stringify({ awards, reason }) }),
  stuckInspectSpin: (roundId: string) =>
    req<any>(`/api/admin/marketplace/chips/spin/${encodeURIComponent(roundId)}`),
  stuckResolveSpin: (roundId: string, body: { userId: number; place: number; reason: string }) =>
    req<any>(`/api/admin/marketplace/chips/spin/${encodeURIComponent(roundId)}/resolve`, { method: 'POST', body: JSON.stringify(body) }),
  stuckAbortSpin: (roundId: string, reason: string) =>
    req<any>(`/api/admin/marketplace/chips/spin/${encodeURIComponent(roundId)}/abort`, { method: 'POST', body: JSON.stringify({ reason }) }),
  stuckCloseChipSession: (sessionId: string, reason: string) =>
    req<any>(`/api/admin/marketplace/chips/sessions/${encodeURIComponent(sessionId)}/close`, { method: 'POST', body: JSON.stringify({ reason }) }),
  stuckResolveSessionCredit: (id: string, action: 'cancel' | 'mark_settled', reason: string) =>
    req<any>(`/api/admin/marketplace/chips/session-credits/${encodeURIComponent(id)}/resolve`, { method: 'POST', body: JSON.stringify({ action, reason }) }),
  stuckCancelFunding: (id: string, reason: string) =>
    req<any>(`/api/admin/marketplace/chips/funding/${encodeURIComponent(id)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }),
};
