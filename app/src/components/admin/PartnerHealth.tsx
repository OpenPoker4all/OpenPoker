// SPDX-License-Identifier: AGPL-3.0-only
import { fmtLocalDate, usd } from '../../lib/admin-owner-api';
import { appLocale } from '../../lib/appLocale';
import '../../admin-control.css';

export type HealthLevel = 'good' | 'watch' | 'risk' | 'stopped';
export type Health = { level: HealthLevel; warnings: { code: string; level: HealthLevel; at?: string | null; count?: number }[] };
export type MonthMoney = { month: string; in: number; out: number };
export type PluginVersions = { id: string; runs: string | null; versions: { prNumber: number; commit: string; status: string; reason: string; sentAt: string; isRunning: boolean }[] };

const LEVEL_NAME: Record<HealthLevel, string> = { good: 'Doing well', watch: 'Something waits', risk: 'At risk', stopped: 'Stopped' };
const LEVEL_TONE: Record<HealthLevel, string> = { good: 'ok', watch: 'warn', risk: 'err', stopped: 'err' };
/** What each warning of server/partner-health.js means, and what helps. */
const WARNING: Record<string, string> = {
  banned: 'The account is banned.',
  membership_ended: 'The membership has ended.',
  membership_ending: 'The membership ends soon and will not renew by itself.',
  renewal_unpaid: 'The renewal is on, but there is not enough credit to pay for it.',
  members_waiting: 'Players are waiting to be let into the club.',
  chips_waiting: 'Cash Chip requests are waiting for the organizer.',
  payments_broken: 'The payment connection stopped working and must be connected again.',
  nothing_to_play: 'The club has no table and no tournament.',
  checkout_blocked: 'Buyers cannot pay for what this creator sells.',
  plugins_waiting: 'Plugins are waiting for your review.',
  orders_waiting: 'Payments are waiting for your check.',
};

export const HealthBadge = ({ health }: { health?: Health }) => (health ? <span className={`own-badge ${LEVEL_TONE[health.level]}`}>{LEVEL_NAME[health.level]}</span> : null);

export function HealthCard({ health }: { health?: Health }) {
  if (!health?.warnings.length) return null;
  return (
    <section className="own-card" aria-label="What needs attention">
      <h4>What needs attention</h4>
      <ul className="control-facts">
        {health.warnings.map((warning) => (
          <li key={warning.code}><span className={`own-badge ${LEVEL_TONE[warning.level]}`}>{LEVEL_NAME[warning.level]}</span> <span>{WARNING[warning.code] ?? warning.code}</span>
            {warning.count !== undefined && <> <b>{warning.count}</b></>}{warning.at && <> <span className="muted">{fmtLocalDate(warning.at)}</span></>}</li>
        ))}
      </ul>
    </section>
  );
}

const monthName = (month: string) => new Intl.DateTimeFormat(appLocale(), { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-01T00:00:00Z`));

/** Money by month, for a statement. */
export function MoneyTable({ title, rows, inLabel, outLabel }: { title: string; rows?: MonthMoney[]; inLabel: string; outLabel: string }) {
  if (!rows?.length) return null;
  const sum = (field: 'in' | 'out') => rows.reduce((total, row) => total + row[field], 0);
  return (
    <section className="own-card admin-scroll">
      <h4 style={{ padding: '10px 14px 0' }}>{title}</h4>
      <table className="admin-table">
        <thead><tr><th>Month</th><th>{inLabel}</th><th>{outLabel}</th></tr></thead>
        <tbody>
          {rows.map((row) => <tr key={row.month}><td data-label="Month">{monthName(row.month)}</td><td data-label={inLabel}>{usd(row.in)}</td><td data-label={outLabel}>{usd(row.out)}</td></tr>)}
          {rows.length > 1 && <tr><td data-label="Month"><b>All months</b></td><td data-label={inLabel}><b>{usd(sum('in'))}</b></td><td data-label={outLabel}><b>{usd(sum('out'))}</b></td></tr>}
        </tbody>
      </table>
    </section>
  );
}

const PLUGIN_STATUS: Record<string, string> = { submitted: 'Waiting for review', approved: 'Approved', published: 'Published', rejected: 'Refused', changes_requested: 'Changes asked for' };

export function PluginVersionList({ plugins }: { plugins?: PluginVersions[] }) {
  if (!plugins?.length) return null;
  return (
    <section className="own-card" aria-label="Versions by plugin">
      <h4>Versions by plugin</h4>
      {plugins.map((plugin) => (
        <div key={plugin.id}>
          <p><b translate="no">{plugin.id}</b> {plugin.runs ? <span className="own-badge ok"><span>Runs</span> {plugin.runs}</span> : <span className="own-badge">Not on the site</span>}</p>
          <ul className="control-facts">
            {plugin.versions.map((version) => (
              <li key={version.commit}><b translate="no">PR {version.prNumber} · {version.commit}</b> <span>{PLUGIN_STATUS[version.status] ?? version.status}</span>
                {version.isRunning && <> <span className="own-badge ok">This one runs</span></>} <span className="muted">{fmtLocalDate(version.sentAt)}</span>{version.reason && <p className="muted" translate="no">{version.reason}</p>}</li>
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}
