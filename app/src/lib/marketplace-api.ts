import { controlFetch } from './controlFetch';
import { getToken } from './api';
import type { MarketplacePublisher, PublisherBalance } from './marketplace-commerce-api';
import { appLocale } from './appLocale';
import { freeToTryListing } from './contributorRules';

export type MarketplaceCategory = 'hosting' | 'tools' | 'customization' | 'extensions';
export type MarketplaceDelivery = 'hosted_service' | 'open_source_extension' | 'commercial_module';
export type MarketplaceStatus = 'draft' | 'coming_soon' | 'available' | 'archived';
export type MarketplacePricing = 'free' | 'quote' | 'one_time' | 'monthly' | 'yearly';

export type MarketplaceProduct = {
  /** Set by the server for bundled plug-ins. */
  creator?: string;
  access_scope: 'player' | 'organizer';
  id: string;
  slug: string;
  name: string;
  summary: string;
  description: string;
  category: MarketplaceCategory;
  delivery: MarketplaceDelivery;
  status: MarketplaceStatus;
  pricing: MarketplacePricing;
  price_cents: number | null;
  currency: 'EUR' | 'RON' | 'USD';
  features: string[];
  featured: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type MarketplaceProductInput = Omit<MarketplaceProduct, 'id' | 'creator' | 'created_at' | 'updated_at'>;

export type MarketplaceSettings = {
  title: string;
  subtitle: string;
  contact_note: string;
  requests_enabled: boolean;
};

export type MarketplaceRequest = {
  id: number;
  product_id: string;
  user_id: number;
  product_name: string;
  user_nick?: string;
  message: string;
  status: 'pending' | 'approved' | 'declined';
  response: string;
  created_at: string;
  updated_at: string;
};

export type MarketplaceEntitlement = {
  id: number;
  product_id: string;
  user_id: number;
  product_name: string;
  user_nick?: string;
  status: 'active' | 'revoked';
  expires_at: string | null;
  note?: string;
  created_at: string;
  updated_at: string;
};

export type MarketplaceCatalog = {
  products: MarketplaceProduct[];
  settings: MarketplaceSettings;
  checkout_enabled: false;
};

export type PublicContributor = {
  id: string;
  display_name: string;
  kind: 'individual' | 'company';
  products: Pick<MarketplaceProduct, 'id' | 'name' | 'slug'>[];
};

export type FoundingCreator = {
  id: string;
  handle: string;
  display_name: string;
  kind: 'individual' | 'company';
  role: string;
  verified: boolean;
  summary: string;
  plugins: string[];
};

export type EcosystemPlugin = {
  id: string;
  slug: string;
  name: string;
  category: string;
  tier: string;
  creator_id: string;
  creator_name: string;
  status: string;
  play_money_free: boolean;
  play_path: string;
  summary: string;
  creator_fee: string;
  platform_meter: string;
  highlights: string[];
  availability_state: 'active' | 'paused_low_credits' | 'paused_membership';
  paused_low_credits: boolean;
};

export type EcosystemSnapshot = {
  platform: { name: string; open_source_repo: string; license: string; play_money_default: boolean };
  tariffs: {
    currency: string;
    creator_royalty_bps: number;
    organizer_membership_cents: number;
    contributor_membership_cents: number;
    cash_table_setup_cents: number;
    table_edit_cents: number;
    tournament_creator_fixed_cents: number;
    tournament_player_cents: number;
    tournament_player_volume_threshold: number;
    tournament_player_volume_cents: number;
    spin_setup_cents: number;
    spin_launch_cents: number;
    slot_thousand_spins_cents: number;
    cash_chips_pack_chips: number;
    cash_chips_pack_cents: number;
    nervixpay_fee_bps: number;
    nervixpay_fee_cap_cents: number;
  };
  founding_creators: FoundingCreator[];
  plugins: EcosystemPlugin[];
};

export type MarketplaceAccount = {
  creatorOffers?: string[];
  creatorPurchases?: {active: string[]; pending: string[]; checkouts?: Record<string, string>};
  requests: MarketplaceRequest[];
  entitlements: MarketplaceEntitlement[];
};

export type MarketplaceAdminData = MarketplaceAccount & {
  products: MarketplaceProduct[];
  settings: MarketplaceSettings;
  stats: { products: number; published: number; pending: number; active_access: number };
};

export type ManagementMode = 'off' | 'observe' | 'enforce';
export const MANAGEMENT_PRODUCT_IDS = new Set(['cash-games-manager', 'tournaments-manager', 'spin-and-go-manager', 'sit-and-go-manager', 'social-casino-manager']);
export type ManagementPlugin = {
  id: string;
  name: string;
  summary: string;
  implemented: boolean;
  scope: string;
  capabilities: string[];
};
export type ManagementAccess = {
  product_id: string;
  active: boolean;
  expires_at: string | null;
  can_manage: boolean;
  reason: string;
};
export type ManagementCatalog = {
  mode: ManagementMode;
  plugins: ManagementPlugin[];
};
export type ManagementAccount = ManagementCatalog & { access: ManagementAccess[] };
export type PublisherOfferHealth = {
  product_id: string;
  publisher_id: string;
  availability_state: 'active' | 'paused_low_credits' | 'paused_membership';
  paused_low_credits: boolean;
  required_commission_cents: number;
  available_cents: number;
};
export type PublisherSale = {
  product_id: string; product_name: string; status: 'paid' | 'payment_review' | 'refunded';
  price_cents: number; commission_cents: number; paid_at: string;
};
export type PublisherSales = {
  paid_count: number; gross_cents: number; commission_cents: number; net_cents: number;
  refunded_count: number; refunded_cents: number; review_count: number; review_cents: number;
  recent: PublisherSale[];
};
export type PublisherAccount = { publisher: MarketplacePublisher | null; balance: PublisherBalance | null; offers?: PublisherOfferHealth[]; sales: PublisherSales | null; membership_active: boolean; submission_enabled: boolean; checkout_enabled: false };

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await controlFetch(path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `The request failed (${response.status}).`);
  return data as T;
}

const ADMIN = '/api/admin/marketplace';

export type SlotPluginSummary = {
  id: string;
  name: string;
  creator: string;
  tier: string;
  play_money_free: boolean;
  reels: number;
  rows: number;
  min_bet: number;
  max_bet: number;
  declared_rtp_pct: number;
  verified_rtp_pct: number;
  summary: string;
};

export type SlotSpinResult = {
  plugin_id: string;
  bet: number;
  stops: number[];
  grid: string[][];
  wins: { line: number; symbol: string; count: number; payout: number }[];
  payout: number;
  net: number;
  balance: number;
  play_money: true;
};

export type WorldBridgeStatus = {
  enabled: boolean;
  door: string;
  worldOrigin: string | null;
  portal_url: string | null;
  claimsCount: number;
};

export const marketplaceApi = {
  freeGamingo: () => request<{ installed: boolean; organizerInstalled: boolean; platformPublished: boolean; canManage: boolean; games: {id:string;title:string;cover?:string}[] }>('/api/marketplace/gamingo/free-play'),
  installGamingo: (installed:boolean) => request('/api/marketplace/gamingo/free-play','PUT',{installed}),
  playGamingo: (gameId:string) => request<{embedUrl?:string;launchUrl?:string}>('/api/marketplace/gamingo/free-play/launch','POST',{gameId}),
  gamingoCatalog: () => request<{ games: { id: string; title: string; available: boolean }[] }>('/api/marketplace/gamingo/catalog'),
  contributors: () => request<{ contributors: PublicContributor[] }>('/api/marketplace/contributors'),
  ecosystem: () => request<EcosystemSnapshot>('/api/marketplace/ecosystem'),
  slotPlugins: () => request<{ plugins: SlotPluginSummary[] }>('/api/plugins/slots'),
  spinSlotPlugin: (pluginId: string, bet: number) => request<SlotSpinResult>(`/api/plugins/slots/${encodeURIComponent(pluginId)}/spin`, 'POST', { bet }),
  worldStatus: () => request<WorldBridgeStatus>('/api/world/status'),
  createWorldClaim: (kind: string, sourceId: string) => request<{ claimId: string; url: string; door: string }>('/api/world/claim', 'POST', { kind, sourceId }),
  catalog: () => request<MarketplaceCatalog>('/api/marketplace'),
  checkoutCreator: (productId: string, expectedPriceCents: number, idempotencyKey: string) =>
    request<{checkoutUrl: string}>('/api/marketplace/checkout', 'POST', {productId, expectedPriceCents, idempotencyKey, network: 'polygon', token: 'USDC'}),
  mine: () => request<MarketplaceAccount>('/api/marketplace/me'),
  management: () => request<ManagementCatalog>('/api/marketplace/management'),
  managementMine: () => request<ManagementAccount>('/api/marketplace/management/me'),
  publisher: () => request<PublisherAccount>('/api/marketplace/publisher'),
  registerPublisher: (body: { displayName: string; kind: 'individual' | 'company'; nervixpayMerchantId: string }) => request<{ publisher: MarketplacePublisher }>('/api/marketplace/publisher', 'POST', body),
  requestAccess: (product_id: string, message: string) => request<{ request: MarketplaceRequest }>(
    '/api/marketplace/requests', 'POST', { product_id, message },
  ),
  admin: {
    get: () => request<MarketplaceAdminData>(ADMIN),
    createProduct: (product: MarketplaceProductInput) => request<{ product: MarketplaceProduct }>(`${ADMIN}/products`, 'POST', product),
    updateProduct: (id: string, product: Partial<MarketplaceProductInput>) => request<{ product: MarketplaceProduct }>(
      `${ADMIN}/products/${encodeURIComponent(id)}`, 'PATCH', product,
    ),
    updateSettings: (settings: MarketplaceSettings) => request<{ settings: MarketplaceSettings }>(`${ADMIN}/settings`, 'PATCH', settings),
    reviewRequest: (id: number, status: MarketplaceRequest['status'], response: string) => request<{ request: MarketplaceRequest }>(
      `${ADMIN}/requests/${encodeURIComponent(id)}`, 'PATCH', { status, response },
    ),
    grantAccess: (body: { product_id: string; user_id: number; expires_at?: string | null; note?: string }) => request<{ entitlement: MarketplaceEntitlement }>(
      `${ADMIN}/entitlements`, 'POST', body,
    ),
    revokeAccess: (id: number) => request<{ entitlement: MarketplaceEntitlement }>(`${ADMIN}/entitlements/${encodeURIComponent(id)}`, 'PATCH', { status: 'revoked' }),
  },
};

export const MARKETPLACE_CATEGORY_LABELS: Record<MarketplaceCategory, string> = {
  hosting: 'Hosting', tools: 'Organizer tools', customization: 'Customization', extensions: 'Extensions',
};

export const MARKETPLACE_DELIVERY_LABELS: Record<MarketplaceDelivery, string> = {
  hosted_service: 'OpenPlayers service', open_source_extension: 'Open-source extension', commercial_module: 'Commercial module',
};

export function marketplacePrice(product: Pick<MarketplaceProduct, 'pricing' | 'price_cents' | 'currency'> & Partial<Pick<MarketplaceProduct, 'delivery'>>): string {
  if (product.pricing === 'free') return 'Free';
  if (freeToTryListing(product)) return 'Free in Play Money';
  if (product.pricing === 'quote' || product.price_cents === null) return 'Request a quote';
  const amount = new Intl.NumberFormat(appLocale(), { style: 'currency', currency: product.currency }).format(product.price_cents / 100);
  return amount + (product.pricing === 'monthly' ? ' / month' : product.pricing === 'yearly' ? ' / year' : '');
}
