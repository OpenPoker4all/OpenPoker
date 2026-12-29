// SPDX-License-Identifier: AGPL-3.0-only
// Search, timelines and versions for the admin console (server/admin-find.js, admin-timeline.js, admin-versions.js).
import { api } from './api';
import { req } from './admin-owner-api';
import { adminCampaignsApi } from './campaigns-api';

export type FindKind = 'player' | 'hand' | 'table' | 'tournament' | 'club' | 'transaction' | 'order' | 'club_order' | 'report' | 'support' | 'change' | 'mission' | 'banner' | 'campaign' | 'settings';
export type FindResult = {
  kind: FindKind; id: string; title: string; note?: string; at?: string; isExact: boolean; flag?: 'deleted' | 'banned'; by?: 'email';
  facts?: Record<string, string | number | null>; people?: { id: number; nick: string; role: string }[]; hand?: string | null;
};
export type TimelineKind = 'player' | 'table' | 'tournament' | 'campaign';
export type TimelineSource = 'money' | 'hands' | 'entries' | 'reports' | 'support' | 'sessions' | 'account' | 'changes';
export type TimelineEvent = { type: TimelineSource; id: number; at: string | null } & Record<string, any>;
export type TimelinePage = { name: string | null; exists: boolean; sources: TimelineSource[]; events: TimelineEvent[]; before: string | null; olderHandsWaiting: number; changesWaiting: boolean };
export type VersionKind = 'table' | 'tournament' | 'mission' | 'banner' | 'campaign' | 'settings' | 'casino';
export type Changes = Record<string, { from: unknown; to: unknown }>;
export type Version = { id: number; at: string | null; actor: string | null; event: 'saved' | 'created' | 'deleted' | 'before'; changes: Changes | null; putBack: Changes };
export type VersionList = { exists: boolean; name: string; latest: number; isComplete: boolean; blocked: string | null; wholeChips: boolean; versions: Version[] };

const query = (values: Record<string, string | number | undefined>) =>
  new URLSearchParams(Object.entries(values).filter(([, value]) => value !== undefined && value !== '').map(([key, value]) => [key, String(value)]));

/** Every version goes back through the save its own form uses, with the same limits and checks. */
const SAVE: Record<VersionKind, (body: any) => Promise<unknown>> = {
  table: (body) => api.admin.saveTable(body),
  tournament: (body) => api.admin.saveTournament(body),
  mission: (body) => api.admin.saveMission(body),
  banner: (body) => api.admin.saveBanner(body),
  campaign: (body) => adminCampaignsApi.save(body),
  settings: (body) => api.admin.saveSettings(body),
  casino: (body) => req('/api/admin/casino/config', { method: 'POST', body: JSON.stringify(body) }),
};

export const adminFindApi = {
  find: (q: string) => req<{ results: FindResult[] }>(`/api/admin/find?${query({ q })}`),
  timeline: (kind: TimelineKind, id: string, only?: string, before?: string) => req<TimelinePage>(`/api/admin/timeline?${query({ kind, id, only, before })}`),
  versions: (kind: VersionKind, id: string) => req<VersionList>(`/api/admin/versions?${query({ kind, id })}`),
  /** Put one version back. Refused when something was saved since `latest`, the newest version the list showed. */
  async putBack(kind: VersionKind, id: string, version: number, latest: number): Promise<void> {
    const wanted = await req<{ latest: number; save: unknown }>(`/api/admin/versions?${query({ kind, id, version })}`);
    if (wanted.latest !== latest) throw new Error('Someone saved a newer version meanwhile. Look at the list again.');
    await SAVE[kind](wanted.save);
  },
};
