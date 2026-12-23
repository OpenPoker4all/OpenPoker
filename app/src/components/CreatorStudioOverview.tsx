import React, { useEffect, useState } from 'react';
import { contributorApi, type Contribution } from '../lib/contributor-api';
import { useApp } from '../lib/store';
import { CreatorSales } from './CreatorSales';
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
      .then((data) => {
        if (!live) return;
        setRows(data.submissions || []);
        setLoaded(true);
      })
      .catch(() => { if (live) setLoaded(false); });
    return () => { live = false; };
  }, [userId]);

  const liveCount = rows.filter((r) => r.status === 'published').length;
  const reviewCount = rows.filter((r) => r.status === 'submitted' || r.status === 'approved').length;

  return (
    <section className="th-setup-banner" aria-label="Creator Studio Summary">
      <div className="th-setup-top">
        <div>
          <p className="th-eyebrow">YOUR PLUGINS</p>
          <h2 style={{ margin: '0 0 4px', fontSize: 20 }}>From idea to Marketplace</h2>
          <p className="op-studio-copy">
            Test your plugin free in Play Money. To submit it for review, you need a $9 monthly Creator membership and an approved publisher profile.
          </p>
        </div>
        <div className="th-actions">
          <button type="button" className="th-btn th-btn-primary" onClick={() => document.getElementById('creator-submissions')?.scrollIntoView({block:'start'})}>Submit a plugin</button>
          <button type="button" className="th-btn" onClick={() => navigate('/creators')}>Meet creators</button>

        </div>
      </div>

      {loaded && <div className="op-stats">
        <div><strong>{liveCount}</strong> Published</div>
        <div><strong>{reviewCount}</strong> In review or approved</div>
      </div>}
      <div className="th-grid">
        <article className="th-card">
          <h3>Paid Offers Are Separate</h3>
          <p>Membership and publisher approval do not automatically publish a plugin or create a paid offer. An admin must explicitly record a price after publication. A completed eligible sale carries a 20% platform commission; approval, sales, and earnings are not guaranteed.</p>
        </article>
        <article className="th-card">
          <h3>Release Requirements</h3>
          <p>Activate membership → register and receive publisher approval → submit a tested PR targeting <code>main</code> → merge it → deploy its plugin registration → admin publication.</p>
        </article>
      </div>

      <CreatorSales userId={userId} />

      {rows.length > 0 && (
        <div className="th-table-wrap op-releases">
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
                  <td data-label="Plugin"><strong>{row.plugin_id}</strong></td>
                  <td data-label="Status"><span className={statusBadgeClass(row.status)}>{row.status}</span></td>
                  <td data-label="PR">#{row.pr_number}</td>
                  <td data-label="Release">{row.installed ? 'Live in build' : 'Pending release'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
