// SPDX-License-Identifier: AGPL-3.0-only
// Promotion campaigns, for players (server/campaigns-http.js) and for the admin console.
import { req } from './admin-owner-api';
import { appLocale } from './appLocale';
import { PROMO_ART } from './promoArt';

export type GoalKind = 'join' | 'hands' | 'wins' | 'tournaments' | 'info';
export type RewardKind = 'PLAY' | 'TICKET' | 'GEM';
export type Audience = 'everyone' | 'new' | 'returning' | 'active' | 'players';

/** A running promotion as a player sees it. */
export type Campaign = {
  id: string; title: string; subtitle: string; details: string; image: string; link: string; optIn: boolean;
  goalKind: GoalKind; goal: number; reward: number; rewardKind: RewardKind; perPlayer: number; endsAt: string;
  rewardsLeft: number | null; mine: { progress: number; rewards: number; paid: number } | null;
};
export type CampaignPrize = { type: 'campaign_reward'; campaignId: string; title: string; amount: number; kind: RewardKind };

/** What the admin form edits; field names are those of the server. */
export type CampaignDraft = {
  id?: string; title: string; subtitle: string; details: string; image: string; link: string; sort: number;
  audience: Audience; audience_days: number; audience_players: string; opt_in: boolean;
  goal_kind: GoalKind; goal: number; reward: number; reward_kind: RewardKind; per_player: number; budget: number;
  starts_at: string | null; ends_at: string | null;
};
export type CampaignResults = { joined: number; played: number; rewarded: number; rewards: number; returned: number; cost: number; left: number };
export type AdminCampaign = Omit<CampaignDraft, 'id' | 'opt_in'> & {
  id: string; opt_in: number; status: 'draft' | 'live' | 'ended'; spent: number; ended_at: string | null; ended_reason: 'budget' | 'date' | 'stopped' | null;
  seen_at: string | null; created_by: string; created_at: string; results: CampaignResults | null;
};
export type CampaignPreview = { players: number; rewards: number; mostRewards: number; mostCost: number; problem: string | null };
export type CampaignList = { now: string; limits: { dailyChips: number; issuedTodayChips: number }; campaigns: AdminCampaign[] };

const ADMIN = '/api/admin/campaigns';
const post = <T>(path: string, body: unknown = {}) => req<T>(path, { method: 'POST', body: JSON.stringify(body) });
const one = (id: string, action: string) => `${ADMIN}/${encodeURIComponent(id)}/${action}`;

export const campaignsApi = {
  running: () => req<{ campaigns: Campaign[] }>('/api/campaigns'),
  join: (id: string) => post<{ ok: true; prize: CampaignPrize | null }>(`/api/campaigns/${encodeURIComponent(id)}/join`),
};
export const adminCampaignsApi = {
  list: () => req<CampaignList>(ADMIN),
  save: (draft: Partial<CampaignDraft>) => post<{ ok: true; id: string }>(ADMIN, draft),
  remove: (id: string) => post(ADMIN, { id, delete: true }),
  preview: (draft: CampaignDraft) => post<CampaignPreview>(`${ADMIN}/preview`, draft),
  start: (id: string) => post(one(id, 'start')),
  stop: (id: string) => post(one(id, 'stop')),
  seen: (id: string) => post(one(id, 'seen')),
  extend: (id: string, change: { budget?: number; ends_at?: string }) => post(one(id, 'extend'), change),
};

const count = (value: number) => value.toLocaleString(appLocale());
/** A label and its number: "Hands to play: 1" reads right for one and for many, in every language. */
export type Fact = { label: string; value: string | null };
const GOALS: Record<GoalKind, string> = { join: 'Join this promotion', hands: 'Hands to play', wins: 'Hands to win', tournaments: 'Tournaments to play', info: '' };
export const goalFact = (kind: GoalKind, goal: number): Fact => ({ label: GOALS[kind], value: kind === 'join' ? null : count(goal) });
const REWARDS: Record<RewardKind, string> = { PLAY: 'Play chips', TICKET: 'Tickets', GEM: 'Gems' };
export const rewardFact = (kind: RewardKind, amount: number): Fact => ({ label: REWARDS[kind], value: count(amount) });

const ART: Record<GoalKind, string> = { join: PROMO_ART.welcome, hands: PROMO_ART.leaderboard, wins: PROMO_ART.allin, tournaments: PROMO_ART.battle, info: PROMO_ART.freeroll };
export const campaignArt = ({ image, goalKind }: Pick<Campaign, 'image' | 'goalKind'>) => image || ART[goalKind];

export function isCampaignPrize(d: unknown): d is CampaignPrize {
  const e = d as Partial<CampaignPrize> | null;
  return !!e && e.type === 'campaign_reward' && typeof e.title === 'string' && typeof e.amount === 'number' && typeof e.kind === 'string' && e.kind in REWARDS;
}
export const campaignToast = (prize: CampaignPrize) => ({ kind: 'reward' as const, title: 'Promotion reward received', body: `${prize.title} · +${count(prize.amount)} ${prize.kind}`, link: '/cashier' });
