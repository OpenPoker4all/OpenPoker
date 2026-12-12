import React, { useEffect, useState } from 'react';
import { contributorApi, type Contribution } from '../lib/contributor-api';
import { useApp } from '../lib/store';
import '../tenant-hub.css';

function statusBadgeClass(status: string) {
  if (status === 'published') return 'th-badge th-badge-live';
  if (status === 'revoked' || status === 'rejected') return 'th-badge th-badge-paused';
  return 'th-badge th-badge-review';
}

export function CreatorStudioOverview({ userId }: { userId: number }) {
  const { navigate } = useApp();
  const [rows, setRows] = useState<Contribution[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    contributorApi.list(false)
      .then((data) => { if (live) setRows(data.submissions || []); })
      .catch(() => { /* handled by lower workspace */ })
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, [userId]);

  const liveCount = rows.filter((r) => r.status === 'published').length;
  const reviewCount = rows.filter((r) => r.status === 'submitted' || r.status === 'approved').length;

  return (
    <section className="th-setup-banner" aria-label="Creator Studio Summary">
      <div className="th-setup-top">
        <div>
          <p className="th-eyebrow">CREATOR STUDIO · CREATOR.OPENPLAYERS.LIVE</p>
          <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>Build, Submit &amp; Publish Reviewed Plugins</h2>
          <p style={{ margin: 0, color: '#b7b0be', fontSize: 13 }}>
            Test free in Play Money. A $9/mo Contributor membership and approved publisher profile let you submit a passing OpenPoker PR for review; they do not automatically publish a plugin or create a paid offer.
          </p>
        </div>
        <div className="th-actions">
          <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/creators')}>Public Creators Directory →</button>
          <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>Marketplace</button>
        </div>
      </div>

      <div className="th-grid">
        <article className="th-card">
          <h3>Paid Offers Are Separate</h3>
          <p>An admin must explicitly record a price after publication. A completed eligible sale carries a 20% platform commission; approval, sales, and earnings are not guaranteed.</p>
        </article>
        <article className="th-card">
          <h3>Live Plugins</h3>
          <p><strong>{loaded ? liveCount : '…'}</strong> published in Marketplace · <strong>{loaded ? reviewCount : '…'}</strong> in review / approved.</p>
        </article>
        <article className="th-card">
          <h3>Release Requirements</h3>
          <p>Activate membership → register and receive publisher approval → submit a tested PR targeting <code>main</code> → merge it → deploy its plugin registration → admin publication.</p>
        </article>
      </div>

      {rows.length > 0 && (
        <div className="th-table-wrap">
          <table className="th-table">
            <thead>
              <tr>
                <th>Plugin</th>
                <th>Status</th>
                <th>PR</th>
                <th>Release</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id}>
                  <td><strong>{row.plugin_id}</strong></td>
                  <td><span className={statusBadgeClass(row.status)}>{row.status}</span></td>
                  <td>#{row.pr_number}</td>
                  <td>{row.installed ? 'Live in build' : 'Pending release'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
