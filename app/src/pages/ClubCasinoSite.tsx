import React, { useEffect, useState } from 'react';
import { PageShell } from '../components/PageShell';
import { useApp } from '../lib/store';
import { tenantApi, type TenantCasino } from '../lib/tenant-api';
import { appLocale } from '../lib/appLocale';
import '../tenant-hub.css';

export function ClubCasinoSite({ slug }: { slug: string }) {
  const { user, navigate } = useApp();
  const [casino, setCasino] = useState<TenantCasino | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError('');
    tenantApi.current(slug)
      .then((info) => {
        if (!live) return;
        setCasino(info.casino || null);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : 'Casino could not be loaded.');
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => { live = false; };
  }, [slug]);

  const isOwner = Boolean(user && casino && user.id === casino.ownerId);

  return (
    <PageShell activeTop="poker">
      <main className="th-shell" aria-label="Organizer Casino Website">
        {loading ? (
          <section className="th-hero"><div><p className="th-eyebrow">OPENPLAYERS CASINO</p><h1>Loading casino…</h1></div></section>
        ) : error || !casino ? (
          <section className="th-hero">
            <div>
              <p className="th-eyebrow">CASINO NOT FOUND</p>
              <h1>This casino website is not active yet</h1>
              <p>{error || `No club is registered at ${slug}.openplayers.live.`}</p>
            </div>
            <div className="th-actions">
              <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organizers')}>Browse Organizers</button>
              <button type="button" className="th-btn" onClick={() => navigate('/my-page?tab=overview')}>Start Your Own Casino</button>
            </div>
          </section>
        ) : !casino.active ? (
          <section className="th-hero">
            <div>
              <p className="th-eyebrow">CASINO PAUSED</p>
              <h1>{casino.name}</h1>
              <p>{casino.message || 'This casino website is paused until the organizer renews their subscription.'}</p>
              <div className="th-url-pill">{casino.url}</div>
            </div>
            <div className="th-actions">
              {isOwner ? (
                <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organiser?tab=management')}>Renew Subscription &amp; Re-open →</button>
              ) : (
                <button type="button" className="th-btn" onClick={() => navigate('/organizers')}>Back to Organizers</button>
              )}
            </div>
          </section>
        ) : (
          <>
            <header className="th-hero">
              <div>
                <p className="th-eyebrow">INDEPENDENT ORGANIZER CASINO</p>
                <h1>{casino.name}</h1>
                <p>{casino.description || `Hosted by ${casino.ownerNick}. Play using this club's Cash Chips and enabled plugins.`}</p>
                <div className="th-url-pill">{casino.url}</div>
              </div>
              <div className="th-actions">
                {isOwner ? (
                  <button type="button" className="th-btn th-btn-primary" onClick={() => navigate('/organiser')}>Super Admin Panel →</button>
                ) : (
                  <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(`/organizers?club=${casino.ownerId}`)}>Join / Club Details</button>
                )}
                <button type="button" className="th-btn" onClick={() => navigate('/cashier?tab=clubs')}>Club Cashier</button>
              </div>
            </header>

            <section style={{ marginBottom: 22 }}>
              <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Live Cash Tables ({casino.liveTables?.length || 0})</h2>
              {!casino.liveTables?.length ? (
                <div className="th-card"><p>No cash tables are open right now.{isOwner ? ' Open Super Admin → My Tables to launch your first cash game.' : ''}</p></div>
              ) : (
                <div className="th-grid">
                  {casino.liveTables.map((t) => (
                    <article key={t.id} className="th-card">
                      <h3>{t.name}</h3>
                      <div className="th-meta">
                        <span>{t.game.toUpperCase()}</span>
                        <span>Blinds {t.sb}/{t.bb}</span>
                        <span>{t.seats}-max</span>
                        <span>Rake {t.rake_percent}% (cap {t.rake_cap})</span>
                      </div>
                      <button type="button" className="th-btn th-btn-primary" onClick={() => navigate(`/table/${encodeURIComponent(t.id)}`)}>Open Table</button>
                    </article>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 style={{ margin: '0 0 12px', fontSize: 18 }}>Club Tournaments ({casino.liveTournaments?.length || 0})</h2>
              {!casino.liveTournaments?.length ? (
                <div className="th-card"><p>No tournaments scheduled right now.{isOwner ? ' Open Super Admin → My Tables to schedule a tournament.' : ''}</p></div>
              ) : (
                <div className="th-grid">
                  {casino.liveTournaments.map((t) => (
                    <article key={t.id} className="th-card">
                      <h3>{t.name}</h3>
                      <div className="th-meta">
                        <span>{t.mode}</span>
                        <span>Ticket {(t.buyin + t.fee).toLocaleString(appLocale())} Cash Chips</span>
                        <span>{t.entrants} entrants</span>
                      </div>
                      <button type="button" className="th-btn" onClick={() => navigate(`/tournaments?id=${encodeURIComponent(t.id)}`)}>View Tournament</button>
                    </article>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </PageShell>
  );
}
