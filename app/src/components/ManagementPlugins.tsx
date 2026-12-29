import { appLocale } from '../lib/appLocale';
import { useEffect, useState } from 'react';
import { marketplaceApi, type ManagementAccount, type ManagementAccess, type ManagementMode } from '../lib/marketplace-api';
import { freeWeekAccessNote } from '../lib/hostFreeWeek';
import { useI18n } from '../lib/i18n';
import '../management-plugins.css';

const modeLabels: Record<ManagementMode, string> = {
  off: 'Community access', observe: 'Preparing for activation', enforce: 'Paid access required',
};

function dateLabel(value: string, locale = appLocale()) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(date);
}

/** Read-only service information; access is always decided again by the server. */
export function ManagementPlugins({ userId, admin = false, onSelect }: {
  userId?: number; admin?: boolean; onSelect?: (productId: string) => void;
}) {
  const [data, setData] = useState<ManagementAccount | null>(null);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true); setData(null); setError('');
    const request = userId ? marketplaceApi.managementMine() : marketplaceApi.management().then((catalog) => ({ ...catalog, access: [] }));
    request.then((result) => { if (!cancelled) setData(result); })
      .catch((failure: unknown) => { if (!cancelled) setError(failure instanceof Error ? failure.message : 'Unable to load plugins.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [userId, retry]);

  return <section className={`mg-section${admin ? ' mg-section-admin' : ''}`} aria-label="Organizer plugins">
    <div className="mg-heading">
      <div><span className="mg-eyebrow">ORGANIZER TOOLS</span><h3>{admin ? 'Plugin policy' : 'Choose what to host.'}</h3></div>
      <button type="button" className="mg-link" disabled={loading} onClick={() => setRetry((value) => value + 1)}>{loading ? 'Loading…' : 'Refresh'}</button>
    </div>
    <p className="mg-intro">Plugins let organizers manage tables and events on the hosted service. These licenses are separate from player participation and virtual chips.</p>
    {error && <p className="mg-error" role="alert">{error}</p>}
    {loading && <p className="mg-loading" role="status">Checking availability and access…</p>}
    {data && <>
      {admin && <div className="mg-policy"><strong>{modeLabels[data.mode]}</strong><p>{data.mode === 'enforce' ? 'Protected organizer actions require active paid access.' : data.mode === 'observe' ? 'The server tracks actions that will require paid access. Organizers can still use them.' : 'Payment checks are off for this installation. Publishing offers does not enable restrictions.'} This policy applies to the whole installation. Buying a plugin does not grant administrator privileges.</p></div>}
      <div className="mg-grid">
        {data.plugins.map((plugin) => {
          const access = data.access.find((entry) => entry.product_id === plugin.id);
          const available = plugin.implemented;
          const status = !available ? 'In development' : access?.active ? 'Paid access active' : access?.can_manage ? 'Available on this installation' : data.mode === 'enforce' ? 'Activation required' : 'Management supported';
          return <article key={plugin.id} className={`mg-plugin${!available ? ' mg-plugin-planned' : ''}`}>
            <div className="mg-plugin-top"><span className={`mg-status${access?.active ? ' mg-status-active' : ''}`}>{status}</span><span className="mg-plugin-symbol" aria-hidden="true">{plugin.id === 'cash-games-manager' ? '♠' : plugin.id === 'tournaments-manager' ? '♜' : plugin.id === 'spin-and-go-manager' ? '◉' : '◇'}</span></div>
            <h4>{plugin.name}</h4><p>{plugin.summary}</p>
            {plugin.capabilities.length > 0 && <ul>{plugin.capabilities.map((capability) => <li key={capability}>{capability}</li>)}</ul>}
            {access?.active && <p className="mg-validity">{access.expires_at ? `Valid until ${dateLabel(access.expires_at)}` : 'No expiration date'}</p>}
            {onSelect && <button className="mg-link" type="button" onClick={() => onSelect(plugin.id)}>{available ? 'View offer and terms' : 'Check availability'} <span aria-hidden="true">→</span></button>}
          </article>;
        })}
      </div>
      <div className="mg-principles"><p><strong>Paid access is protected.</strong> If a publisher runs out of credit, new sales pause. Existing paid access continues.</p><p><strong>The code stays open source.</strong> Hosted service terms do not change your AGPL rights to the OpenPoker code.</p></div>
      {admin && <p className="mg-footnote">Manual access does not prove payment. Link each commercial activation to a verified order. Online payment collection is currently disabled.</p>}
    </>}
  </section>;
}

export function ManagementAccessNotice({ name, access, mode, loading, error, onMarketplace, onRetry, freeWeekUntil }: {
  name: string; access?: ManagementAccess; mode?: ManagementMode; loading: boolean; error: string;
  onMarketplace: () => void; onRetry: () => void;
  /** End of the Organizer free week, when it covers this access: then nothing was paid for it. */
  freeWeekUntil?: string | null;
}) {
  const { t } = useI18n();
  // The page translator cannot match a sentence with a date in it, so this one is translated here.
  const activeText = freeWeekUntil ? freeWeekAccessNote(dateLabel(freeWeekUntil), t)
    : [t('Paid management access active'), access?.expires_at && dateLabel(access.expires_at)].filter(Boolean).join(' → ');
  return <div className={`mg-host-access${access?.active ? ' mg-host-access-active' : ''}`} aria-live="polite">
    <div><strong>{name}</strong><span>{loading ? 'Checking your management access…' : error ? 'Access could not be checked.' : access?.active ? activeText : access?.can_manage && mode !== 'enforce' ? 'Management is available on this installation. Commercial activation is being prepared.' : 'An active paid plugin is required to create this game.'}</span></div>
    {error ? <><p role="alert">{error}</p><button type="button" className="mg-link" onClick={onRetry}>Try again</button></> : !loading && !access?.active && <button type="button" className="mg-link" onClick={onMarketplace}>{t('Marketplace')} →</button>}
    <small>Existing games, invitations and safe cleanup remain available. Players do not need this management plugin.</small>
  </div>;
}
