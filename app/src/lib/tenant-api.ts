import { getToken } from './api';

export type TenantCasino = {
  kind: 'casino';
  active: boolean;
  ownerId: number;
  slug: string;
  url: string;
  previewPath: string;
  name: string;
  description?: string;
  entryFeeCents?: number;
  ownerNick: string;
  ownerAvatar?: string;
  country?: string;
  memberCount?: number;
  liveTables?: Array<{
    id: string;
    name: string;
    game: string;
    sb: number;
    bb: number;
    min_buyin: number;
    max_buyin: number;
    seats: number;
    rake_percent: number;
    rake_cap: number;
  }>;
  liveTournaments?: Array<{
    id: string;
    name: string;
    mode: string;
    buyin: number;
    fee: number;
    starting_stack: number;
    status: string;
    start_at: string;
    entrants: number;
  }>;
  expiresAt?: string;
  message?: string;
};

export type TenantInfo = {
  kind: 'hub' | 'creator' | 'casino';
  baseDomain: string;
  subdomain: string | null;
  creatorStudioUrl?: string;
  casino?: TenantCasino | null;
};

export type CreatorDirectoryEntry = {
  id: string;
  ownerId: number;
  name: string;
  slug: string;
  bio: string;
  status: string;
  nick: string;
  avatar: string;
  country: string;
  studioUrl: string;
  pluginCount: number;
  plugins: Array<{
    id: string;
    slug: string;
    name: string;
    category: string;
    summary: string;
    status: string;
  }>;
};

async function req<T>(path: string, body?: unknown): Promise<T> {
  const token = getToken();
  const res = await fetch(path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status}).`);
  return data as T;
}

export const tenantApi = {
  current: (slug?: string) => req<TenantInfo>(slug ? `/api/tenant?slug=${encodeURIComponent(slug)}` : '/api/tenant'),
  creators: () => req<{ creators: CreatorDirectoryEntry[]; studioUrl: string }>('/api/creators'),
  setSlug: (slug: string) => req<{ ownerId: number; slug: string; url: string; previewPath: string }>('/api/organizers/me/slug', { slug }),
};
