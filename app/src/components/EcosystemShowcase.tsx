import { useEffect, useState } from 'react';
import { marketplaceApi, type EcosystemSnapshot } from '../lib/marketplace-api';

const PLUGIN_FALLBACK_LABELS: Record<string, string> = {
  'club-entry': 'Club Entry',
};

export function EcosystemShowcase({ onNavigate, onSelectProduct }: {
  onNavigate: (path: string) => void;
  onSelectProduct: (productId: string) => void;
}) {
  const [data, setData] = useState<EcosystemSnapshot | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    marketplaceApi.ecosystem()
      .then((snapshot) => { if (active) setData(snapshot); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Ecosystem catalog unavailable.'); });
    return () => { active = false; };
  }, []);

  if (error) {
    return <section className="mp-section mp-container" aria-label="OpenPlayers Ecosystem">
      <div className="mp-notice mp-notice-error" role="alert">{error}</div>
    </section>;
  }
  if (!data) return null;

  return (
    <section id="marketplace-ecosystem" className="mp-section mp-container mp-ecosystem" aria-labelledby="marketplace-ecosystem-title">
      <div className="mp-section-heading">
        <div>
          <span className="mp-eyebrow">OPENPLAYERS.LIVE · OPENPOKER ECOSYSTEM</span>
          <h2 id="marketplace-ecosystem-title">Founding Creators &amp; Launch Plugins</h2>
        </div>
        <p>Clone OpenPoker, test everything free in Play Money, get merged to main, and earn directly via NervixPay while OpenPlayers powers the runtime meter.</p>
      </div>

      <div className="mp-ecosystem-creators" aria-label="Founding Creators">
        {data.founding_creators.map((creator) => (
          <article key={creator.id} className="mp-creator-spotlight">
            <div className="mp-creator-spotlight-top">
              <span className="mp-creator-badge">{creator.verified ? 'Verified Founding Creator' : creator.kind}</span>
              <span className="mp-creator-kind">{creator.kind === 'company' ? 'Ecosystem Partner' : 'Core Founder'}</span>
            </div>
            <h3>{creator.display_name}</h3>
            <p className="mp-creator-role">{creator.role}</p>
            <p>{creator.summary}</p>
            <div className="mp-creator-plugins">
              {creator.plugins.map((pid) => (
                <button key={pid} type="button" className="mp-pill-btn" onClick={() => onSelectProduct(pid)}>
                  {data.plugins.find((p) => p.id === pid)?.name || PLUGIN_FALLBACK_LABELS[pid] || pid}
                </button>
              ))}
            </div>
          </article>
        ))}
      </div>

      <div className="mp-ecosystem-plugins" aria-label="First Launch Plugins">
        {data.plugins.map((plugin) => (
          <article key={plugin.id} className={`mp-eco-card ${plugin.paused_low_credits ? 'mp-eco-card-paused' : ''}`}>
            <div className="mp-eco-card-head">
              <span className="mp-eyebrow">{plugin.tier.toUpperCase()} · {plugin.creator_name}</span>
              <span className={`mp-eco-status ${plugin.paused_low_credits ? 'mp-eco-paused' : 'mp-eco-live'}`}>
                {plugin.paused_low_credits ? 'Paused (Low Creator Credits)' : plugin.play_money_free ? 'Play Money Free' : 'Organizer Asset'}
              </span>
            </div>
            <h3>{plugin.name}</h3>
            <p>{plugin.summary}</p>
            <dl className="mp-eco-rates">
              <div><dt>Creator Earnings</dt><dd>{plugin.creator_fee}</dd></div>
              <div><dt>Platform Meter</dt><dd>{plugin.platform_meter}</dd></div>
            </dl>
            <ul className="mp-eco-highlights">
              {plugin.highlights.map((item) => <li key={item}>{item}</li>)}
            </ul>
            <div className="mp-eco-actions">
              <button type="button" className="mp-button mp-button-primary" onClick={() => onNavigate(plugin.play_path)}>
                {plugin.play_money_free ? 'Try in Play Money' : 'Open Organizer Transfers'}
              </button>
              <button type="button" className="mp-button mp-button-secondary" onClick={() => onSelectProduct(plugin.id)}>
                View terms
              </button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
