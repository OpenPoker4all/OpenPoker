// SPDX-License-Identifier: AGPL-3.0-only
/** What the helper on the game's server reports (deploy/host_helper.py), and how the admin words it. */
import { appLocale } from './appLocale.ts';

export type HostAction = 'backup_now' | 'test_restore' | 'apply_restore' | 'rollback';
export type HostRelease = {
  sha: string; at: string | null; kind: 'release' | 'rollback' | 'rehearsal' | 'earlier'; result: 'ok' | 'failed';
  by?: string; previousSha?: string | null; rehearsal?: string; changes?: string[];
};
export type HostBackup = { name: string; size: number; at: string };
export type HostState = {
  at: string; running: string | null; previous: string | null; releases: HostRelease[];
  backups: { daily: HostBackup[]; hourly: HostBackup[] };
  offsite: { at: string; newest: string; count: number; bytes: number } | null;
  restoreTests: { at: string; kind: 'start' | 'copy'; ok: boolean; message: string }[];
  busySince?: string | null;
  disk: { free: number; total: number };
  request: { id: string; action: HostAction; status: 'running' | 'done' | 'failed' | 'refused'; message: string; startedAt: string; finishedAt?: string } | null;
};
export type HostSummary = {
  reporting: boolean; state: HostState | null; waitMinutes: number;
  health: { sha: string; first_at: string; last_at: string; requests: number; errors: number; starts: number }[];
  waiting: { id: string; action: HostAction; actor: string; actorId: number; reason: string; target?: string; startsAt: string } | null;
  open: { id: string; action: HostAction; status: string } | null;
  pendingRestore: { size: number; queuedAt: string } | null;
};
export type RestoreLoss = { accounts: number; hands: number; transactions: number; supportRequests: number; newestInCopy: string | null };

export const HOST_ACTIONS: Record<HostAction, string> = {
  backup_now: 'Back up now', test_restore: 'Start the site on a copy', apply_restore: 'Apply the queued restore', rollback: 'Go back one release',
};
const HOUR = 3_600_000;
const MB = 1024 * 1024;

export const shortSha = (sha?: string | null) => (sha ? sha.slice(0, 8) : '—');
export const whole = (value: number) => value.toLocaleString(appLocale());
export const fileSize = (bytes: number) => (bytes >= 1024 * MB
  ? `${(bytes / (1024 * MB)).toLocaleString(appLocale(), { maximumFractionDigits: 1 })} GB`
  : bytes >= MB ? `${whole(Math.round(bytes / MB))} MB` : `${whole(Math.max(1, Math.round(bytes / 1024)))} KB`);

/** "3 hours ago", in whole units. */
export function age(at?: string | null, now = Date.now()): string {
  const passed = now - Date.parse(at ?? '');
  if (Number.isNaN(passed)) return 'never';
  const words = new Intl.RelativeTimeFormat(appLocale(), { numeric: 'auto' });
  if (passed < HOUR) return words.format(-Math.round(passed / 60_000), 'minute');
  if (passed < 48 * HOUR) return words.format(-Math.round(passed / HOUR), 'hour');
  return words.format(-Math.round(passed / (24 * HOUR)), 'day');
}

export type BackupTile = { label: string; ok: boolean; value: string; note: string };

/** When a copy was made, from its name: backup-20261228-041500.db.cms, in UTC. */
export function madeAt(name?: string): string | undefined {
  const [, y, mo, d, h, mi, s] = /^backup-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)\./.exec(name ?? '') ?? [];
  return y && `${y}-${mo}-${d}T${h}:${mi}:${s}Z`;
}

/** The five things that must hold for the backups to be worth something. Limits match deploy/health_alert.py. */
export function backupTiles(state: HostState | null, now = Date.now()): BackupTile[] {
  const isRecent = (at: string | undefined, hours: number) => Boolean(at) && now - Date.parse(at!) < hours * HOUR;
  const [hourly, daily] = [state?.backups.hourly[0], state?.backups.daily[0]];
  const offsite = state?.offsite;
  const latest = (kind: 'start' | 'copy') => state?.restoreTests.find((item) => item.kind === kind);
  const [start, opened] = [latest('start'), latest('copy')];
  const newest = madeAt(offsite?.newest);
  const outcome = (test?: { ok: boolean; at: string }) => (test ? `${test.ok ? 'passed' : 'failed'} ${age(test.at, now)}` : 'never');
  return [
    { label: 'Hourly copy', ok: isRecent(hourly?.at, 3), value: age(hourly?.at, now), note: hourly ? `${fileSize(hourly.size)}, on the game server` : 'No hourly copy was found.' },
    { label: 'Daily copy', ok: isRecent(daily?.at, 26), value: age(daily?.at, now), note: daily ? `${fileSize(daily.size)}, on the game server` : 'No daily copy was found.' },
    { label: 'Copy on another server', ok: isRecent(offsite?.at, 26) && isRecent(newest, 26), value: age(newest, now), note: offsite ? `${whole(offsite.count)} copies, ${fileSize(offsite.bytes)}. Last fetched ${age(offsite.at, now)}.` : 'The other server has not reported yet.' },
    { label: 'Site starts on a copy', ok: Boolean(start?.ok) && isRecent(start?.at, 8 * 24), value: outcome(start), note: start?.message ?? 'Tested by itself once a week, with a fresh copy of the live data.' },
    { label: 'Encrypted backup opens', ok: Boolean(opened?.ok) && isRecent(opened?.at, 35 * 24), value: outcome(opened), note: opened?.message ?? 'Run tools/backup-restore-test.sh on the owner\'s Mac, once a month.' },
  ];
}

/** How a release behaved, in words. */
export function healthText(health: HostSummary['health'], sha: string): string {
  const row = health.find((item) => item.sha === sha);
  if (!row || !row.requests) return 'no figures';
  const share = (row.errors / row.requests) * 100;
  const text = share > 0 && share < 0.01 ? 'under 0.01' : share.toLocaleString(appLocale(), { maximumFractionDigits: 2 });
  return `${whole(row.errors)} of ${whole(row.requests)} requests failed (${text}%), started ${whole(row.starts)}×`;
}

export function lossText(loss: RestoreLoss): string {
  const parts = [[loss.accounts, 'new accounts'], [loss.hands, 'hands'], [loss.transactions, 'balance changes'], [loss.supportRequests, 'support requests']] as const;
  const lost = parts.filter(([n]) => n > 0).map(([n, label]) => `${whole(n)} ${label}`);
  return lost.length ? `Restoring it removes ${lost.join(', ')} made since. Changes to older rows go back too.` : 'No new accounts, hands or balance changes were made since. Changes to older rows go back.';
}
