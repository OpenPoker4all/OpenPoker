import React, { useEffect, useState } from 'react';
import { PageShell } from '../components/PageShell';
import { useApp } from '../lib/store';
import { tenantApi, type CreatorDirectoryEntry } from '../lib/tenant-api';
import '../tenant-hub.css';

export function Creators() {
  const { user, navigate } = useApp();
  const [creators, setCreators] = useState<CreatorDirectoryEntry[]>([]);
  const [studioUrl, setStudioUrl] = useState('https://creator.openplayers.live');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    let live = true;
    tenantApi.creators()
      .then((res) => {
        if (!live) return;
        setCreators(res.creators || []);
        if (res.studioUrl) setStudioUrl(res.studioUrl);
      })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : 'Could not load creators.'); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  return (
    <PageShell activeTop="contributor">
      <main className="th-shell" aria-label="OpenPlayers Creators">
        <header className="th-hero">
          <div>
            <p className="th-eyebrow">OPENPLAYERS CREATORS</p>
            <h1>Plugin &amp; Game Creators</h1>
            <p>Independent developers who build poker formats, casino games, and tools for Organizer casinos. Creators keep 80% of eligible Marketplace sales.</p>
            <div className="th-url-pill">{studioUrl}</div>
          </div>
          <div className="th-actions">
            <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(user && !user.is_guest ? '/contributor' : '/login')}>
              {user && !user.is_guest ? 'Open Creator Studio →' : 'Sign in to Become a Creator'}
            </button>
            <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>Browse Marketplace</button>
          </div>
        </header>

        {error && <div className="th-card"><p role="alert">{error}</p></div>}
        {loading ? (
          <div className="th-card"><p>Loading creators…</p></div>
        ) : !creators.length ? (
          <div className="th-card">
            <h2>Be one of the first Creators</h2>
            <p>Build a game or tool, test it free in Play Money, and publish it to the Marketplace with a $9/mo Creator subscription.</p>
            <div className="th-actions">
              <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/contributor')}>Open Creator Studio</button>
            </div>
          </div>
        ) : (
          <div className="th-grid">
            {creators.map((c) => (
              <article key={c.id} className="th-card">
                <div className="th-setup-top">
                  <h2>{c.name}</h2>
                  <span className="th-badge th-badge-live">{c.pluginCount} {c.pluginCount === 1 ? 'plugin' : 'plugins'}</span>
                </div>
                <p>{c.bio || `Verified OpenPlayers plugin creator (${c.nick}).`}</p>
                {c.plugins.length > 0 && (
                  <div className="th-meta">
                    {c.plugins.slice(0, 4).map((p) => (
                      <span key={p.id}>• {p.name}</span>
                    ))}
                  </div>
                )}
                <div className="th-actions">
                  <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>View in Marketplace</button>
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </PageShell>
  );
}
