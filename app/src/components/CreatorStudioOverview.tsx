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
          <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>Build, Publish &amp; Monetize Your Plugins</h2>
          <p style={{ margin: 0, color: '#b7b0be', fontSize: 13 }}>
            Test free in Play Money. With a $9/mo Creator subscription, publish approved plugins to the Marketplace and earn 80% of eligible organizer sales (20% platform fee).
          </p>
        </div>
        <div className="th-actions">
          <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/creators')}>Public Creators Directory →</button>
          <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>Marketplace</button>
        </div>
      </div>

      <div className="th-grid">
        <article className="th-card">
          <h3>Monetization Split</h3>
          <p><strong>80% Creator / 20% OpenPlayers</strong> on eligible paid Marketplace listings and club customizations.</p>
        </article>
        <article className="th-card">
          <h3>Live Plugins</h3>
          <p><strong>{loaded ? liveCount : '…'}</strong> published in Marketplace · <strong>{loaded ? reviewCount : '…'}</strong> in review / approved.</p>
        </article>
        <article className="th-card">
          <h3>4-Step Release Path</h3>
          <p>1. Activate $9/mo → 2. Create Publisher Profile → 3. Submit Tested PR → 4. Approved &amp; Live in Marketplace.</p>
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
