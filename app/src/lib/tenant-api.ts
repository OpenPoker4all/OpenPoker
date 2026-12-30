import { getToken } from './api';
import type { ClubChipBadgeSpec } from './clubChipBadge';

export type TenantCasinoTier = {
  id: string;
  slug: string;
  name: string;
  description: string;
  period: 'weekly' | 'monthly';
  price_cents: number;
  included_club_chips: number;
  includes_world_salon: boolean;
};

export type TenantCasinoPlugin = {
  id: string;
  name: string;
  summary: string;
  category: string;
  creator?: string;
  play_path?: string;
};

export type TenantCasino = {
  kind: 'casino';
  active: boolean;
  ownerId: number;
  slug: string;
  redirectedFrom?: string;
  url: string;
  previewPath: string;
  name: string;
  description?: string;
  entryFeeCents?: number;
  chipUnit?: string;
  chipUnitNote?: string;
  badge?: ClubChipBadgeSpec | null;
  reputation?: { votes: number; stars: number | null };
  membershipStatus?: 'owner' | 'pending' | 'approved' | 'rejected' | 'removed' | null;
  /** The viewer is the owner, a member or inside a free week, so the club's tables and events open for them. */
  viewerCanPlay?: boolean;
  tiers?: TenantCasinoTier[];
  plugins?: TenantCasinoPlugin[];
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
  crownChampions?: Array<{start:string; nick:string}> | null;
  crownBoard?: { start: string; places: Array<{ place: number; nick: string }> } | null;
  liveTournaments?: Array<{
    play_money?: number;
    clubInvite?: string;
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
  redirectedFrom?: string;
  creatorStudioUrl?: string;
  casino?: TenantCasino | null;
};

export function clubCasinoShareUrl(slug?: string | null, baseDomain = 'openplayers.live'): string {
  const clean = String(slug || '').trim().toLowerCase();
  if (!clean) return '';
  return `https://${clean}.${baseDomain}`;
}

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
  /** The creator of the built-in games, credited by the code and not by an account. */
  verified?: boolean;
  builtInCount?: number;
  pluginCount: number;
  plugins: Array<{
    /** Where the game opens, when it can be played at once. */
    play_path?: string;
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
