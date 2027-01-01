import { getToken, toSameBuild } from './api';
import type { ClubChipBadgeSpec } from './clubChipBadge';

export type ClubMembershipStatus = 'pending' | 'approved' | 'rejected' | 'removed' | null;
export type OrganizerClub = {
  ownerId: number; membershipActive: boolean; nick: string; avatar: string; country: string; name: string; description: string;
  slug?: string; casinoUrl?: string; previewPath?: string; badge?: ClubChipBadgeSpec | null;
  /** What joining costs now. 0 for every Club while the server has paid entry switched off (`paidEntryEnabled` false). */
  entryFeeCents: number; paidEntryEnabled?: boolean; optionalVerificationEnabled?: boolean; verifiedMembershipAvailable?: boolean; paidEntryAvailable?: boolean; chipUnit?: string; chipUnitNote?: string; memberCount: number; hands30d: number; tournamentEntrants30d: number;
  maxTournamentEntrants: number; cashChipRake30d: number; score: number; pluginsUsed: number; reputation: { votes: number; stars: number | null }; membershipStatus?: ClubMembershipStatus;
  /** The Club lets new members in free for a week. */
  freeWeekOffered?: boolean;
  /** Owner only: the saved choice, also while entry is free and the offer has no use. */
  freeWeekEnabled?: boolean;
  /** Signed-in players only. */
  freeWeek?: ClubFreeWeek;
  tables?: Array<{ id: string; name: string; game: string; seats: number; minBuyin?: number }>;
};
export type ClubFreeWeek = { available: boolean; active: boolean; used: boolean; expiresAt: string | null };
export type ClubRequest = { userId: number; nick: string; avatar: string; country: string; status: string; message: string; createdAt: string; updatedAt: string };
export type ClubOrder = { organizerId?: number; couponCode?: string; couponCents?: number; id: string; status: string; amountCents: number; expiresAt?: string; checkoutUrl: string | null };
export type ClubSubscriptionTier = {
  id: string; organizer_id: number; slug: string; name: string; description: string;
  period: 'weekly' | 'monthly'; price_cents: number; included_club_chips: number;
  includes_world_salon: boolean; active: boolean; disclaimer: string;
};

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = getToken();
  const response = await fetch(path, {
    method,
    headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Organizer request failed (${response.status}).`);
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  return data as T;
}

export type ClubCoupon = {code:string; issuedCents:number; remainingCents:number; createdAt:string};
export const organizersApi = {
  coupons: () => request<{coupons:ClubCoupon[]; walletEnabled?:boolean}>('/api/club-entry/coupons'),
  redeemCoupon: (body:{target?:'wallet'; code:string; amountCents:number; organizerId:number|null; key:string}) =>
    request<{coupons:ClubCoupon[]}>('/api/club-entry/coupons','POST',body),
  library: (id:number) => request<{plugins:{id:string;name:string;summary:string;category:string;creator?:string;play_path?:string;visible?:boolean}[]}>(`/api/organizers/${encodeURIComponent(id)}/library`),
  showPlugin: (productId: string, visible: boolean) => request<{visible:boolean}>('/api/organizers/me/public-plugin', 'POST', {productId,visible}),
  pluginOrders: () => request<{orders:{id:string;name:string;status:string;price_cents:number;currency:string;created_at:string}[]}>('/api/organizers/me/plugin-orders'),
  list: (search = '', sort: 'rank' | 'newest' = 'rank', offset = 0, limit = 20) => request<{ clubs: OrganizerClub[]; total: number; offset: number; limit: number }>(`/api/organizers?search=${encodeURIComponent(search)}&sort=${sort}&offset=${offset}&limit=${limit}`),
  profile: (id: number) => request<OrganizerClub>(`/api/organizers/${encodeURIComponent(id)}`),
  saveProfile: (body: { name: string; description: string; entryFeeCents: number; freeWeekEnabled?: boolean }) => request<OrganizerClub>('/api/organizers/me/profile', 'POST', body),
  setChipUnit: (body: { chipUnit: string; chipUnitNote?: string }) => request<{ ownerId: number; chipUnit: string; chipUnitNote: string }>('/api/organizers/me/chip-unit', 'POST', body),
  tiers: (id: number) => request<{ tiers: ClubSubscriptionTier[] }>(`/api/organizers/${encodeURIComponent(id)}/tiers`),
  upsertTier: (body: { slug: string; name: string; description?: string; period: 'weekly' | 'monthly'; priceCents: number; includedClubChips?: number; includesWorldSalon?: boolean }) =>
    request<{ tier: ClubSubscriptionTier }>('/api/organizers/me/tiers', 'POST', body),
  vote: (id: number, stars: number) => request<{stars:number}>(`/api/organizers/${encodeURIComponent(id)}/vote`, 'POST', {stars}),
  knock: (id: number, message: string) => request<{ status: string }>(`/api/organizers/${encodeURIComponent(id)}/knock`, 'POST', { message }),
  requests: () => request<{ requests: ClubRequest[]; pending: number }>('/api/organizers/me/requests'),
  respond: (userId: number, decision: 'approved' | 'rejected', reviewedAt: string) => toSameBuild(() => request<{ status: string }>(`/api/organizers/me/requests/${encodeURIComponent(userId)}/respond`, 'POST', { decision, reviewedAt })),
  startFreeWeek: (id: number) => request<ClubFreeWeek>(`/api/organizers/${encodeURIComponent(id)}/free-week`, 'POST', {}),
  leave: (id: number) => request<{ status: string }>(`/api/organizers/${encodeURIComponent(id)}/leave`, 'POST', {}),
  entry: (id: number, membership?: 'verified', checkoutCents?: number) => request<{ order: ClubOrder; paymentReady: boolean }>(`/api/organizers/${encodeURIComponent(id)}/entry`, 'POST', membership ? { membership, checkoutCents } : {}),
  order: (id: string) => request<{ order: ClubOrder; membership?: { status: string } | null }>(`/api/club-entry/orders/${encodeURIComponent(id)}`),
  verify: async (id: string, paymentId: string) => {
    for (let attempt = 0; ; attempt += 1) {
      try { return await request<{ order: ClubOrder; membership?: { status: string } | null }>(`/api/club-entry/orders/${encodeURIComponent(id)}/verify`, 'POST', { paymentId }); }
      catch (error) {
        const status = (error as Error & { status?: number }).status;
        if (attempt >= 2 || ![502, 503, 504].includes(status || 0)) throw error;
        await new Promise((resolve) => window.setTimeout(resolve, 300 * (attempt + 1)));
      }
    }
  },
};
