import { useEffect, useState } from 'react';
import { marketplaceApi, type EcosystemSnapshot, type SlotSpinResult, type WorldBridgeStatus } from '../lib/marketplace-api';

const PLUGIN_FALLBACK_LABELS: Record<string, string> = {
  'club-entry': 'Club Entry',
};

export function EcosystemShowcase({ onNavigate, onSelectProduct }: {
  onNavigate: (path: string) => void;
  onSelectProduct: (productId: string) => void;
}) {
  const [data, setData] = useState<EcosystemSnapshot | null>(null);
  const [world, setWorld] = useState<WorldBridgeStatus | null>(null);
  const [spinResult, setSpinResult] = useState<SlotSpinResult | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    marketplaceApi.ecosystem()
      .then((snapshot) => { if (active) setData(snapshot); })
      .catch((err: unknown) => { if (active) setError(err instanceof Error ? err.message : 'Ecosystem catalog unavailable.'); });
    marketplaceApi.worldStatus()
      .then((status) => { if (active) setWorld(status); })
      .catch(() => { /* optional world bridge */ });
    return () => { active = false; };
  }, []);

  async function trySlotSpin(pluginId: string) {
    setBusyId(pluginId);
    setActionNote('');
    try {
      const res = await marketplaceApi.spinSlotPlugin(pluginId, 100);
      setSpinResult(res);
      setActionNote(`Emerald Orbit Play Money spin: bet 100, won ${res.payout} (Play Money balance: ${res.balance}).`);
    } catch (err) {
      setActionNote(err instanceof Error ? err.message : 'Sign in to spin Play Money slot plugins.');
    } finally {
      setBusyId('');
    }
  }

  async function openWorldSalon() {
    if (!world?.enabled) {
      onSelectProduct('nervix-world-bridge');
      return;
    }
    setBusyId('nervix-world-bridge');
    setActionNote('');
    try {
      const claim = await marketplaceApi.createWorldClaim('club_salon', 'openplayers-marketplace');
      window.open(claim.url, '_blank', 'noopener,noreferrer');
      setActionNote('Opened Nervix World 3D Salon (bld_dangg).');
    } catch {
      if (world.portal_url) window.open(world.portal_url, '_blank', 'noopener,noreferrer');
      else setActionNote('Sign in to claim your Nervix World 3D Salon pass.');
    } finally {
      setBusyId('');
    }
  }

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
      {actionNote && <div className="mp-notice" role="status">{actionNote}</div>}
      {spinResult && (
        <div className="mp-notice" role="status" aria-label="Emerald Orbit Spin Result">
          <strong>{spinResult.plugin_id}</strong> · Center row: {spinResult.grid.map((col) => col[1]).join(' | ')} · Payout: {spinResult.payout} Play Chips
        </div>
      )}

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
                {plugin.availability_state === 'paused_membership' ? 'Sales paused (Creator membership expired)' : plugin.paused_low_credits ? 'Paused (Low Creator Credits)' : plugin.play_money_free ? 'Play Money Free' : 'Organizer Asset'}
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
              {plugin.id === 'emerald-orbit-slots' ? (
                <button type="button" className="mp-button mp-button-primary" disabled={busyId === plugin.id} onClick={() => void trySlotSpin(plugin.id)}>
                  {busyId === plugin.id ? 'Spinning...' : 'Spin 100 Play Chips'}
                </button>
              ) : plugin.id === 'nervix-world-bridge' && world?.enabled ? (
                <button type="button" className="mp-button mp-button-primary" disabled={busyId === plugin.id} onClick={() => void openWorldSalon()}>
                  {busyId === plugin.id ? 'Opening...' : 'Enter 3D Salon'}
                </button>
              ) : (
                <button type="button" className="mp-button mp-button-primary" onClick={() => onNavigate(plugin.play_path)}>
                  {plugin.play_money_free ? 'Try in Play Money' : 'Open Organizer Transfers'}
                </button>
              )}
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
