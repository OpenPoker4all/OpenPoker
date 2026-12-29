// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useState } from 'react';
import { readAnalytics, type Totals } from '../../lib/admin-insight-api';
import { appLocale } from '../../lib/appLocale';
import { useLoaded } from '../../lib/useLoaded';
import { DayBars } from './DayBars';
import { LoadState } from './LoadState';
import '../../admin-control.css';

const RANGES = [7, 30, 90];
const NUMBERS: [keyof Totals, string, string][] = [['players', 'Players who played', 'Players per day'], ['joined', 'New accounts', 'New accounts per day'], ['hands', 'Hands players sat in', 'Hands per day']];
const count = (value: number) => value.toLocaleString(appLocale());
const weekName = (day: string) => new Intl.DateTimeFormat(appLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));

function Change({ now, before }: { now: number; before: number }) {
  if (!before) return <span className="muted small">None in the period before</span>;
  const percent = Math.round(((now - before) / before) * 100);
  return <span className="muted small"><b>{percent > 0 ? '+' : ''}{percent}%</b> <span>against the period before</span> ({count(before)})</span>;
}
const Back = ({ label, value, joined }: { label: string; value: number | null; joined: number }) => (
  <td data-label={label}>{value === null ? <span className="muted">Not over yet</span> : joined ? `${count(value)} (${Math.round((value / joined) * 100)}%)` : '—'}</td>
);

/** Admin console "Analytics": who came, who played, and who came back. People only. */
export function AdminAnalytics() {
  const [days, setDays] = useState(30);
  const read = useCallback(() => readAnalytics(days), [days]);
  const { data, error, reload } = useLoaded(read);
  const shop: [string, number][] = data ? [['Guests who tried a table', data.guests], ['Plugin orders started', data.checkouts], ['Plugins bought', data.purchases], ['Memberships renewed', data.renewals]] : [];
  return (
    <>
      <div className="own-header">
        <div><h2 className="admin-title">Analytics</h2><p className="own-sub">Real players only: bots, guests, staff and administrators are left out. Days are UTC days, and today is not over. The period before ends at this time of day too.</p></div>
        <div className="own-actions" role="group" aria-label="Period">{RANGES.map((value) => <button key={value} type="button" className={`own-tab${days === value ? ' is-active' : ''}`} aria-pressed={days === value} onClick={() => setDays(value)}>{`${value} days`}</button>)}</div>
      </div>
      <LoadState error={error} isEmpty={!data} onRetry={() => void reload()} />
      {data && data.days !== days && !error && <p className="muted" role="status">Loading…</p>}
      {data?.days === days && (
        <>
          <div className="analytics-numbers">
            {NUMBERS.map(([key, label, chart]) => (
              <section key={key} className="own-card" aria-label={label}>
                <h3>{label}</h3>
                <p className="analytics-total">{count(data.now[key])}</p>
                <Change now={data.now[key]} before={data.before[key]} />
                <DayBars label={chart} values={data.series.map((item) => ({ day: item.day, value: item[key] }))} />
              </section>
            ))}
          </div>
          <section className="control-block">
            <h3>Who came back</h3>
            <p className="muted small">Of the players who joined in a week, how many played in their first, second and fourth week.</p>
            <div className="admin-card admin-scroll">
              <table className="admin-table">
                <thead><tr><th>Joined in the week of</th><th>New accounts</th><th>First week</th><th>Second week</th><th>Fourth week</th></tr></thead>
                <tbody>{[...data.cohorts].reverse().map((row) => (
                  <tr key={row.week}><td data-label="Joined in the week of">{weekName(row.week)}</td><td data-label="New accounts">{count(row.joined)}</td>
                    <Back label="First week" value={row.first} joined={row.joined} /><Back label="Second week" value={row.second} joined={row.joined} /><Back label="Fourth week" value={row.fourth} joined={row.joined} /></tr>
                ))}</tbody>
              </table>
            </div>
          </section>
          <section className="control-block">
            <h3>Guests and purchases</h3>
            <dl className="control-numbers">{shop.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{count(value)}</dd></div>)}</dl>
          </section>
          <details className="control-block"><summary>Every day as a table</summary>
            <div className="admin-card admin-scroll"><table className="admin-table"><thead><tr><th>Day</th><th>Players who played</th><th>New accounts</th><th>Hands players sat in</th></tr></thead>
              <tbody>{[...data.series].reverse().map((item) => <tr key={item.day}><td data-label="Day">{item.day}</td><td data-label="Players who played">{count(item.players)}</td><td data-label="New accounts">{count(item.joined)}</td><td data-label="Hands players sat in">{count(item.hands)}</td></tr>)}</tbody></table></div>
          </details>
        </>
      )}
    </>
  );
}
