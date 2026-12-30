import React, { useEffect, useState } from 'react';
import { PageShell } from '../components/PageShell';
import { Avatar } from '../components/Avatar';
import { useApp } from '../lib/store';
import { tenantApi, type CreatorDirectoryEntry } from '../lib/tenant-api';
import { copyToClipboard } from '../lib/clipboard';
import '../tenant-hub.css';

export function Creators() {
  const { user, navigate } = useApp();
  const [creators, setCreators] = useState<CreatorDirectoryEntry[]>([]);
  const [studioUrl, setStudioUrl] = useState('https://creator.openplayers.live');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState(false);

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

  const copyCreatorsLink = async () => {
    const share = `${window.location.origin}/#/creators`;
    setNotice('');
    if (await copyToClipboard(share)) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } else {
      setNotice(`Directory link: ${share}`);
    }
  };

  return (
    <PageShell activeTop="contributor" title="Creators">
      <main className="th-shell" aria-label="OpenPlayers Creators">
        <header className="th-hero">
          <div className="th-hero-main">
            <p className="th-eyebrow">OPENPLAYERS CREATORS</p>
            <h1>Plugin &amp; Game Creators</h1>
            <p>Build a game or tool that a club needs. Test it free with Play Money, then submit it for review. When an Organizer buys your approved plugin, you earn a share of the sale.</p>
            <details>
              <summary>How much could I earn?</summary>
              <p>On a $25 plugin sale, the Organizer pays you $25 through NervixPay. The 20% platform commission uses $5 of your prepaid credits. You keep $20 before payment fees, subscription costs and taxes.</p>
              <p>Paid offers require approval and enough credits. Sales are not guaranteed. Revenue sharing gives you no company equity or voting rights.</p>
            </details>
            <div className="th-share-row">
              <span className="th-url-pill">{studioUrl}</span>
              <button type="button" className="th-copy-btn" onClick={() => void copyCreatorsLink()}>
                {copied ? 'Link Copied ✓' : 'Copy Directory Link'}
              </button>
            </div>
          </div>
          <div className="th-actions">
            <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(user && !user.is_guest ? '/contributor' : '/login?returnTo=contributor')}>
              {user && !user.is_guest ? 'Open Creator Studio →' : 'Sign in to Become a Creator'}
            </button>
            <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>Browse Marketplace</button>
            <button type="button" className="th-btn" onClick={() => navigate('/organizers')}>Organizer Casinos</button>
          </div>
        </header>

        {error && <div className="th-card"><p role="alert">{error}</p></div>}
        {notice && <div className="th-card"><p role="status">{notice}</p></div>}
        {loading ? (
          <div className="th-card"><p>Loading creators…</p></div>
        ) : !creators.length ? (
          <div className="th-card">
            <h2>Be one of the first Creators</h2>
            <p>Build a game or tool, test it free in Play Money, and submit it for review. Publishing requires a $9/month Creator subscription and approval.</p>
            <div className="th-actions">
              <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/contributor')}>Open Creator Studio</button>
            </div>
          </div>
        ) : (
          <div className="th-grid">
            {creators.map((c) => (
              <article key={c.id} className="th-card">
                <div className="th-setup-top">
                  <div className="th-creator-head">
                    <Avatar name={c.nick || c.name} src={c.avatar} size={40} />
                    <div>
                      <h2 translate="no">{c.name}</h2>
                      <span className="th-section-sub">@{c.nick} · {c.verified ? 'Verified founding creator' : c.country || 'Global'}</span>
                    </div>
                  </div>
                  <span className="th-badge th-badge-live">{c.pluginCount} {c.pluginCount === 1 ? 'plugin' : 'plugins'}</span>
                </div>
                <p>{c.bio || `Verified OpenPlayers plugin creator (${c.nick}).`}</p>
                {!!c.builtInCount && <p className="th-section-sub">{c.builtInCount} built-in games · {c.pluginCount - c.builtInCount} published {c.pluginCount - c.builtInCount === 1 ? 'submission' : 'submissions'}</p>}
                {c.plugins.length > 0 && (
                  <div className="th-plugin-pills">
                    {(c.verified ? c.plugins : c.plugins.slice(0, 6)).map((p) => (
                      <button
                        key={p.id}
                        type="button"
                        className="th-plugin-pill"
                        onClick={() => navigate(p.play_path || (p.id === 'contrib-rake-lab' ? '/rake-lab' : '/marketplace'))}
                      >
                        {p.name}
                      </button>
                    ))}
                  </div>
                )}
                <div className="th-actions">
                  <button type="button" className="th-btn" onClick={() => navigate('/marketplace')}>View in Marketplace</button>
                  {c.plugins.some((p) => p.id === 'contrib-rake-lab') && (
                    <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/rake-lab')}>Try Rake Lab →</button>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </main>
    </PageShell>
  );
}
