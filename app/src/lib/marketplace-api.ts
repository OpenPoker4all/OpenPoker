import { getToken } from './api';
import type { MarketplacePublisher, PublisherBalance } from './marketplace-commerce-api';

export type MarketplaceCategory = 'hosting' | 'tools' | 'customization' | 'extensions';
export type MarketplaceDelivery = 'hosted_service' | 'open_source_extension' | 'commercial_module';
export type MarketplaceStatus = 'draft' | 'coming_soon' | 'available' | 'archived';
export type MarketplacePricing = 'free' | 'quote' | 'one_time' | 'monthly' | 'yearly';

export type MarketplaceProduct = {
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

export type MarketplaceProductInput = Omit<MarketplaceProduct, 'id' | 'created_at' | 'updated_at'>;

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

export type MarketplaceAccount = {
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
export type PublisherAccount = { publisher: MarketplacePublisher | null; balance: PublisherBalance | null; submission_enabled: false; checkout_enabled: false };

async function request<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (token) headers.authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || `The request failed (${response.status}).`);
  return data as T;
}

const ADMIN = '/api/admin/marketplace';

export const marketplaceApi = {
  freeGamingo: () => request<{ installed: boolean; organizerInstalled: boolean; platformPublished: boolean; canManage: boolean; games: {id:string;title:string;cover?:string}[] }>('/api/marketplace/gamingo/free-play'),
  installGamingo: (installed:boolean) => request('/api/marketplace/gamingo/free-play','PUT',{installed}),
  playGamingo: (gameId:string) => request<{embedUrl:string}>('/api/marketplace/gamingo/free-play/launch','POST',{gameId}),
  gamingoCatalog: () => request<{ games: { id: string; title: string; available: boolean }[] }>('/api/marketplace/gamingo/catalog'),
  contributors: () => request<{ contributors: PublicContributor[] }>('/api/marketplace/contributors'),
  catalog: () => request<MarketplaceCatalog>('/api/marketplace'),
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
      `${ADMIN}/requests/${id}`, 'PATCH', { status, response },
    ),
    grantAccess: (body: { product_id: string; user_id: number; expires_at?: string | null; note?: string }) => request<{ entitlement: MarketplaceEntitlement }>(
      `${ADMIN}/entitlements`, 'POST', body,
    ),
    revokeAccess: (id: number) => request<{ entitlement: MarketplaceEntitlement }>(`${ADMIN}/entitlements/${id}`, 'PATCH', { status: 'revoked' }),
  },
};

export const MARKETPLACE_CATEGORY_LABELS: Record<MarketplaceCategory, string> = {
  hosting: 'Hosting', tools: 'Organizer tools', customization: 'Customization', extensions: 'Extensions',
};

export const MARKETPLACE_DELIVERY_LABELS: Record<MarketplaceDelivery, string> = {
  hosted_service: 'OpenPlayers service', open_source_extension: 'Open-source extension', commercial_module: 'Commercial module',
};

export function marketplacePrice(product: Pick<MarketplaceProduct, 'pricing' | 'price_cents' | 'currency'>): string {
  if (product.pricing === 'free') return 'Free';
  if (product.pricing === 'quote' || product.price_cents === null) return 'Request a quote';
  const amount = new Intl.NumberFormat('en-US', { style: 'currency', currency: product.currency }).format(product.price_cents / 100);
  return amount + (product.pricing === 'monthly' ? ' / month' : product.pricing === 'yearly' ? ' / year' : '');
}
